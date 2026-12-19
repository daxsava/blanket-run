# Blanket Run

Volunteers in Lucknow collect donated blankets and jackets at collection points and deliver them to
night shelters on cold winter nights. Blanket Run shows what every point has in stock, what every
shelter needs, and which pickups volunteers have claimed — and **keeps stock exactly right** when two
volunteers claim the same bundle at the same moment or a shelter's need changes mid-route.

> Status: Phases 0–7 done (data model, claim engine, concurrency tests, seed, API, volunteer app,
> shelter magic links, Hindi, claim expiry, mid-route rerouting, cold-based priority,
> coordinator screen with race test and audit). Deployment and demo polish follow.

## Run it locally

Prerequisites: Node 24 (`.nvmrc`), Docker (OrbStack or Docker Desktop).

```bash
cp .env.example .env      # local settings, no real secrets
npm install
npm run db:up             # DynamoDB Local on :8000
npm run seed              # 4 collection points, 6 shelters in Lucknow
npm test                  # concurrency guarantees against DynamoDB Local
npm run audit             # replay the ledger and compare with live stock
npm run dev:api           # Lambda handler behind a local HTTP adapter, :3001
npm run dev:web           # volunteer app, http://localhost:5173 (also on your phone via LAN IP)
                          # coordinator screen (race test, audit): http://localhost:5173/admin
npm run dev:worker        # sweeper schedule + TTL emulator + Streams poller (same Lambda handlers)
# or all at once: npm run dev
```

## Deploy to AWS

One CDK stack (`packages/infra`) creates everything: the DynamoDB table (Streams + TTL + point-in-time recovery),
three Lambdas (API, sweeper, stream) on Node 24 / arm64, an HTTP API with a Cognito JWT authorizer, a Cognito user
pool with a `coordinators` group, an EventBridge 1-minute schedule, and an Amplify Hosting app for the React build.

```bash
aws login                                   # or: aws configure sso — region ap-south-1
(cd packages/infra && npx cdk bootstrap)    # once per account/region
npm run deploy                              # infra (≈5 min first time), then builds + uploads the web app
npm run seed:aws -- --yes                   # sample Lucknow data; links in .local/shelter-links-aws.md
npm run make-coordinator -- you@example.org # after you sign up in the app: race test + audit access
```

- **Auth:** volunteers sign up with email (Amplify Auth UI, Hindi labels included). The API trusts only the
  verified ID token: `sub` is the volunteer id, `cognito:groups` gates coordinator routes. `AUTH_MODE` is never set in AWS.
- **Shelter portal** routes are the only unauthenticated ones; the magic-link token is the credential, and they are
  throttled to 5 req/s (burst 10). Everything else allows bursts of 200, enough for a 50-racer demo.
- **Streams are filtered** at the event source: only lease removals and need changes invoke the stream Lambda.
- **Demo tools** (the tamper button) are on in the hackathon deploy: `cdk.json` → `demoTools`. Set it to `"false"` for real use.
- **Tear down:** `npm run destroy -w @blanketrun/infra` removes everything, including the table.

Why plain CDK instead of an Amplify Gen 2 backend: the brief wanted claim/stock logic as plain Lambdas with direct
DynamoDB calls. Gen 2 would generate its own CDK around ours; one stack is less to debug. The frontend still uses
**Amplify Hosting** and **Amplify Auth** (the JS library and Authenticator UI) against the stack's Cognito pool.

## Bad connectivity, handled

Volunteers are on phones at night. Every action (claim, pickup, deliver, cancel) goes into a
persistent **outbox** (`packages/web/src/lib/outbox.ts`) with a UUID that is sent as the
`Idempotency-Key` on every attempt:

- **Sending… / Retrying… (try n)** — network error or 5xx: retried with exponential backoff, and immediately when the phone comes back online. Survives a page reload.
- **Confirmed** — server said yes. *Confirmed (already saved)* means an earlier attempt had already reached the server and the reply was lost; the server returned the original result and counted nothing twice.
- **Failed** — a definite no (e.g. someone else claimed it). A failed claim shows the nearest alternative bundles with one-tap claim.

Tick **Simulate bad network** in the app footer to drop ~35% of requests *and* ~35% of replies.

## Claims expire after 45 minutes

A claim that is never picked up goes back into stock automatically — via three independent paths
(claim-time check, a 1-minute sweeper, and DynamoDB TTL → Streams → Lambda as a backstop, because TTL
deletion can lag). Every path writes one `EXPIRED` ledger event; duplicates and races are no-ops.
Details in [docs/data-model.md](docs/data-model.md#claim-expiry-three-independent-paths).
For a live demo set `CLAIM_TTL_SECONDS=60` in `.env`.

DynamoDB Local never runs TTL deletes or Lambda triggers, so `npm run dev:worker` plays those roles
locally, calling the exact `sweeper` and `stream` Lambda handlers that run in AWS.

## Coordinator screen: race test and audit (`/admin`)

- **Race test.** Fires 10, 20 or 50 claims for one bundle as separate HTTP requests at the same moment (in AWS, separate
  Lambda invocations). They use the normal claim path. Result locally: **1 winner, 19 rejected, 19/19 offered an alternative,
  slowest rejection ~225 ms** round trip. The winning claim is then released so the demo can be repeated; both events are
  in the ledger.
- **Audit.** Replays every ledger event from zero and compares it, per point and item, with the live counter and with
  the bundles counted by status. Green when all three agree; mismatched cells turn red.
- **Simulate a bad write** (only with `DEMO_TOOLS=true`): adds 1 to a counter *without* a ledger event — the kind of
  bug the ledger exists to catch — and the audit turns red at once. **Undo** puts it back.
- **Ledger feed:** the latest events, newest first.

Why rejections are fast: a losing claim reads only its idempotency record and the bundle (the bundle carries its
claim's expiry, so no claim read), and simultaneous losers share one alternatives query. A test asserts at most
3 DynamoDB requests per loser, a guarantee that holds on any machine, unlike a wall-clock check against DynamoDB Local.

## Rerouting when a shelter's need changes mid-route

When a shelter lowers its need (or another delivery fills it) while volunteers are already on the road, a Streams-triggered
Lambda works out which loads are now surplus — earliest pickups keep their slot — and suggests the best other shelter by
remaining need and distance: *"Charbagh now needs 6 fewer. Aminabad still needs 15 · 1.6 km away."* The volunteer taps
**Go** or **Keep going**; nothing moves without them. Rerouting never changes stock, so the audit is unaffected.
The app polls every 3 s while a load is on the road, so the card appears within seconds. Details in
[docs/data-model.md](docs/data-model.md#rerouting-mid-route).

## Priority based on cold

Shelters are ranked by an urgency score (0–100) and each shows *why*: **"9°C tonight · 40 people · waiting 4h"**.

| Part | Weight | Full marks at |
|---|---|---|
| Tonight's minimum temperature ([Open-Meteo](https://open-meteo.com), free, no key) | 40% | 2°C (16°C scores 0) |
| People sleeping there | 25% | 60 |
| Age of the oldest open request | 20% | 8 hours |
| Share of people still without an item | 15% | 100% |

A shelter with nothing outstanding scores 0. "Tonight" means the coldest hour from now (or 18:00) until 09:00 local time.
One forecast per ~10 km grid cell, cached for an hour in the table so every Lambda shares it. If Open-Meteo is down
we use the last value, then a seasonal estimate, and the app marks it with `*` instead of passing it off as a forecast.
The score orders the Shelters tab, the volunteer's destination list and reroute suggestions (20% of the reroute score).
When a met need is reopened, its waiting clock restarts.

## Shelters update needs without an account

`npm run seed` writes one secret link per shelter to `.local/shelter-links.md` (gitignored).
Coordinators can rotate a link with `POST /api/admin/shelters/:id/link`.

- The link is `/shelter#t=<256-bit token>`. The token sits in the URL **fragment**, which browsers
  never send to a server or write to access logs; the page sends it to the API in a header.
- Only the token's SHA-256 is stored. Rotating a link deletes the old token in the same transaction,
  so old links stop working at once.
- Staff answer one question per item — *"How many more do you need tonight?"* — with big +/− buttons.
- Each need is version-locked: if two staff save at the same time, one wins and the other sees
  the latest numbers and a request to check and save again. No silent overwrite.
- The page opens in **Hindi** by default (toggle to English); the volunteer app follows the phone's
  language and has the same toggle.

## How concurrency is guaranteed (short version)

Every state change — donation, claim, cancel, expiry, pickup, delivery — is **one DynamoDB
`TransactWriteItems`** that:

1. writes an **idempotency record** (`attribute_not_exists`) so a retried request from a bad network is applied once;
2. updates the **bundle** only if `status` and `version` are what we read (optimistic lock);
3. updates the **stock counter** with `ADD`, conditioned on every decreasing bucket being `>= qty` — **stock cannot go negative**;
4. writes a **ledger event** describing the change — in the same transaction, so ledger and stock can never disagree.

The test suite (`packages/core/test/concurrency.test.ts`) proves it against DynamoDB Local:

| Test | Guarantee |
|---|---|
| 50 parallel claims on one bundle | exactly 1 winner, 49 rejections, each with alternative bundles |
| 100 volunteers on random bundles | no bundle claimed twice |
| same request retried 10× in parallel | applied once, every retry gets the same claim back |
| key reused for a different request | refused |
| claim based on a stale version | rejected (`STALE_VERSION`) |
| expiry racing pickup / cancel racing pickup | exactly one wins |
| full lifecycle | counters = ledger replay = sum of bundles, after every test |

Full data model with access patterns, keys and GSIs: [docs/data-model.md](docs/data-model.md).

## Repository layout

```
packages/core     claim/stock engine, ledger, audit (plain DynamoDB SDK v3 calls)
packages/api      Lambda handler (API Gateway HTTP API v2) + local server adapter
packages/web      React + Vite mobile-first volunteer app
scripts/          seed, audit, create-table
docs/             data model
```
