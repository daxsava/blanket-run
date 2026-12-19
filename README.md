# Blanket Run

Volunteers in Lucknow collect donated blankets and jackets at collection points and deliver them to
night shelters on cold winter nights. Blanket Run shows what every point has in stock, what every
shelter needs, and which pickups volunteers have claimed — and **keeps stock exactly right** when two
volunteers claim the same bundle at the same moment or a shelter's need changes mid-route.

> Status: Phase 0–1 done (data model, claim engine, concurrency tests, seed). UI, expiry, reroute,
> priority, audit page and deployment follow.

## Run it locally

Prerequisites: Node 24 (`.nvmrc`), Docker (OrbStack or Docker Desktop).

```bash
cp .env.example .env      # local settings, no real secrets
npm install
npm run db:up             # DynamoDB Local on :8000
npm run seed              # 4 collection points, 6 shelters in Lucknow
npm test                  # concurrency guarantees against DynamoDB Local
npm run audit             # replay the ledger and compare with live stock
```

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
scripts/          seed, audit, create-table
docs/             data model
```
