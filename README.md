# Blanket Run

Volunteers in Lucknow collect donated blankets and jackets at collection points and deliver them to
night shelters on cold winter nights. Blanket Run shows what every point has in stock, what every
shelter needs, and which pickups volunteers have claimed — and **keeps stock exactly right** when two
volunteers claim the same bundle at the same moment or a shelter's need changes mid-route.

> Status: Phases 0–2 done (data model, claim engine, concurrency tests, seed, API, volunteer app).
> Shelter magic links, expiry, reroute, priority, audit page and deployment follow.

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
```

## Bad connectivity, handled

Volunteers are on phones at night. Every action (claim, pickup, deliver, cancel) goes into a
persistent **outbox** (`packages/web/src/lib/outbox.ts`) with a UUID that is sent as the
`Idempotency-Key` on every attempt:

- **Sending… / Retrying… (try n)** — network error or 5xx: retried with exponential backoff, and immediately when the phone comes back online. Survives a page reload.
- **Confirmed** — server said yes. *Confirmed (already saved)* means an earlier attempt had already reached the server and the reply was lost; the server returned the original result and counted nothing twice.
- **Failed** — a definite no (e.g. someone else claimed it). A failed claim shows the nearest alternative bundles with one-tap claim.

Tick **Simulate bad network** in the app footer to drop ~35% of requests *and* ~35% of replies.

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
