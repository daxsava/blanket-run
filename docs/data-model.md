# Blanket Run — DynamoDB single-table design

One table, `BlanketRun`, on-demand billing, Streams `NEW_AND_OLD_IMAGES`, TTL on `ttl`.
Two overloaded GSIs: `GSI1` (`GSI1PK`/`GSI1SK`) and `GSI2` (`GSI2PK`/`GSI2SK`).

## 1. Access patterns (written first)

| #  | Access pattern                                          | Who                  | How                                                              |
|----|---------------------------------------------------------|----------------------|------------------------------------------------------------------|
| A1 | List all collection points                              | volunteer, coord     | `GSI1` `GSI1PK = POINTS`                                         |
| A2 | Get a point with its stock counters and bundles         | volunteer            | `Query PK = POINT#<id>` (META + STOCK# + BUNDLE#)                |
| A3 | Claim a bundle (atomic, no double-claim, no negative)   | volunteer            | `TransactWriteItems` (see §3)                                    |
| A4 | Find available bundles of an item/size (alternatives)   | claim handler        | `GSI1` `GSI1PK = AVAIL#<item>#<size>` (sparse)                   |
| A5 | List all shelters                                       | volunteer, coord     | `GSI1` `GSI1PK = SHELTERS`                                       |
| A6 | Get a shelter and its needs                             | volunteer, shelter   | `Query PK = SHELTER#<id>` (META + NEED#)                         |
| A7 | Resolve a shelter magic link                            | shelter (no account) | `GetItem PK = TOKEN#<sha256(token)>`                             |
| A8 | Get a claim                                             | volunteer            | `GetItem PK = CLAIM#<id>`                                        |
| A9 | List a volunteer's claims, newest first                 | volunteer            | `GSI1` `GSI1PK = VOL#<volunteerId>`, `GSI1SK = <createdAt>`      |
| A10| Find active claims past their expiry                    | sweeper Lambda       | `GSI2` `GSI2PK = CLAIMS#ACTIVE`, `GSI2SK <= now` (sparse)        |
| A11| Replay the ledger for one point                         | audit page           | `Query PK = LEDGER#<pointId>`                                    |
| A12| Recent ledger events across the city (activity feed)    | coordinator          | `GSI2` `GSI2PK = LEDGER`, newest first                           |
| A13| De-duplicate a retried write                            | every write          | `IDEMP#<key>` item, `attribute_not_exists(PK)` in the same tx    |
| A14| Release claims whose 45-min lease ran out           | TTL → Stream Lambda  | `LEASE#<claimId>` item with `ttl`; REMOVE event → release        |
| A15| Loads on the road to a shelter (for rerouting)       | stream Lambda        | `GSI2` `GSI2PK = ENROUTE#<shelterId>`, sorted by pickup time (sparse) |

## 2. Items

| Entity          | PK                    | SK                                   | GSI1PK / GSI1SK                                  | GSI2PK / GSI2SK                  |
|-----------------|-----------------------|--------------------------------------|--------------------------------------------------|----------------------------------|
| Collection point| `POINT#<pointId>`     | `META`                               | `POINTS` / `<name>`                              |                                  |
| Stock counter   | `POINT#<pointId>`     | `STOCK#<itemType>#<size>`            |                                                  |                                  |
| Bundle          | `POINT#<pointId>`     | `BUNDLE#<bundleId>`                  | `AVAIL#<item>#<size>` / `POINT#<p>#<b>` *only while AVAILABLE* |                    |
| Shelter         | `SHELTER#<shelterId>` | `META`                               | `SHELTERS` / `<name>`                            |                                  |
| Need            | `SHELTER#<shelterId>` | `NEED#<itemType>#<size>`             |                                                  |                                  |
| Magic-link token| `TOKEN#<sha256>`      | `META`                               |                                                  |                                  |
| Claim           | `CLAIM#<claimId>`     | `META`                               | `VOL#<volunteerId>` / `<createdAt>`              | `CLAIMS#ACTIVE` / `<expiresAt>` *while CLAIMED*; `ENROUTE#<shelterId>` / `<pickedUpAt>` *while PICKED_UP* |
| Ledger event    | `LEDGER#<pointId>`    | `<itemType>#<size>#<ulid>`           |                                                  | `LEDGER` / `<at>#<eventId>`      |
| Idempotency rec | `IDEMP#<key>`         | `IDEMP`                              |                                                  |                                  |
| Forecast cache  | `WEATHER#<lat,lng 0.1°>` | `TONIGHT`                          | `minC`, `fetchedAt`, `ttl` (2 days)             |                                  |
| Claim lease     | `LEASE#<claimId>`     | `LEASE`                              | `ttl` = claim expiry (epoch s); deleted on pickup/cancel |                  |

**Sparse indexes do the filtering for us.** A bundle only carries `GSI1PK` while it is AVAILABLE, so A4
never returns claimed bundles. A claim only carries `GSI2PK` while it is CLAIMED, so the sweeper's
query (A10) only ever sees claims that can still expire.

### Stock counter buckets
Each `STOCK#` item holds four buckets of units, which always move together with the bundle's status:

| Bucket      | Meaning                               | Bundle status |
|-------------|---------------------------------------|---------------|
| `onHand`    | at the point, free to claim           | AVAILABLE     |
| `claimed`   | reserved by a volunteer (45-min lease)| CLAIMED       |
| `inTransit` | picked up, on the road                | IN_TRANSIT    |
| `delivered` | handed over at a shelter              | DELIVERED     |

## 3. How concurrency is guaranteed

Every state change is **one `TransactWriteItems`** containing:

1. `IDEMP#<key>` Put — `attribute_not_exists(PK)` → a retried request can never apply twice.
2. Bundle Update — `status = :expected AND version = :v`, then `version = version + 1` (optimistic lock).
3. Stock Update — `ADD` deltas, with `bucket >= :qty` for every bucket that decreases → **stock can never go negative**.
4. Claim Put/Update — status transition guarded by a condition.
5. Ledger event Put — `attribute_not_exists(PK)`; written in the **same transaction** as the stock change,
   so the ledger and the counters can never disagree.

DynamoDB evaluates all conditions and applies all writes atomically, or none. With 20 parallel claims
on one bundle, exactly one transaction sees `status = AVAILABLE AND version = 1`; the rest are cancelled
with `ConditionalCheckFailed` (or `TransactionConflict`, which we retry after re-reading — the re-read
sees `CLAIMED` and returns a clean rejection plus alternative bundles).

### Idempotency
Clients generate a UUID per user action and resend the *same* key on retry. The key's record stores a
hash of the request and the original result:
- same key + same request → original result is returned (`replayed: true`), nothing is written twice;
- same key + different request → `IDEMPOTENCY_KEY_REUSED` error.
Records carry a 24 h `ttl`. (DynamoDB's built-in `ClientRequestToken` only covers 10 minutes and
doesn't return the original result, so we don't rely on it.)

### Claim expiry vs pickup
Both release and pickup require `claim.status = CLAIMED`. Whichever commits first wins; the other is
cancelled. A bundle can't be both released and picked up.

### Claim expiry (three independent paths)
1. **On claim** — `claimBundle` sees a CLAIMED bundle whose claim is past `expiresAt`, releases it, then evaluates the new claim.
2. **Sweeper** — EventBridge `rate(1 minute)` → Lambda queries GSI2 `CLAIMS#ACTIVE` with `GSI2SK <= now` and releases each.
3. **TTL + Streams** — every claim writes a `LEASE#` item with `ttl`. When DynamoDB deletes it, the Stream
   `REMOVE` record triggers a release. TTL deletion is best-effort and can lag, so it is a backstop, never the only path.

All three call the same `releaseClaim(EXPIRED)`, conditioned on `status = CLAIMED AND expiresAt <= now`.
Duplicate triggers, late triggers and pickup-vs-expiry races are therefore no-ops; each expiry writes exactly
one `EXPIRED` ledger event (tested with sweeper + stream + 10 volunteers hitting the same claim at once).

### Rerouting mid-route
A claim in transit sits in sparse GSI2 under `ENROUTE#<shelterId>`. Every `NEED#` change (the shelter edits its
page, or a delivery fills it) reaches the stream Lambda, which runs only if the *outstanding* number changed:
1. Load the loads heading there for that item, oldest pickup first. Earlier pickups keep their slot; later ones absorb the surplus.
2. For each surplus load, score every other shelter: 60% how much of the surplus it absorbs (its need minus loads already
   heading there, minus what this run already promised it) + 40% closeness. Write the best as `reroute` on the claim,
   or a "deliver anyway" note when no shelter needs the item.
3. The volunteer accepts (a transaction moves the claim to `ENROUTE#<new>`, conditioned on the suggestion still being live)
   or ignores it (remembered, so it isn't shown again). Accepting re-evaluates the new destination, so two loads that were
   suggested to the same shelter by separate need changes self-correct.

Rerouting never touches stock or the ledger: the units are already counted `inTransit`; only the destination changes.
Suggestion writes are conditioned on `status = PICKED_UP AND shelterId = <that shelter>`, so they can't land on a
delivered or already-moved load, and delivery is never blocked by a pending suggestion.
