# Blanket Run: submission writeup (Winter Hacks)

> Paste the sections below into the submission form. Fill in the two links first.
>
> - **Repository:** `https://github.com/<your-user>/blanket-run`
> - **Demo video:** `https://youtu.be/<id>` (unlisted; check it opens in a signed-out browser)

---

## The problem

On winter nights in Lucknow, volunteer groups collect donated blankets and jackets at a few collection points and drive
them to night shelters (*rain basera*). Today it runs on WhatsApp messages and a shared spreadsheet, and three things go
wrong every night:

1. **Two volunteers grab the same bundle.** Both drive across the city; one arrives to an empty shelf.
2. **A shelter's need changes while someone is already on the road.** A truck arrives from elsewhere, and the volunteer
   carrying 10 more blankets doesn't find out until they get there, while another shelter a kilometre away goes without.
3. **Nobody trusts the stock count.** After a week of edits nobody can say how many blankets are actually where.

Blanket Run is a phone-first app for those volunteers, the shelters and the coordinator. Its focus is the hard part:
**keeping stock exactly right when everything happens at once.**

## What we built

**For volunteers (mobile web app, English and Hindi)**
- See what every collection point has, by item and size, and **claim a bundle in one tap**.
- Each claim holds the bundle for **45 minutes** with a live countdown, then goes back to stock automatically.
- Shelters are **ranked by urgency**: tonight's forecast minimum temperature (Open-Meteo), the number of people sheltering,
  and how long they've been waiting, with the reason shown, e.g. *"10°C tonight · 60 people · waiting 3h"*.
- If a shelter lowers its need while you're driving, you get a **reroute suggestion** to the best nearby shelter that
  still needs it (by remaining need, distance and urgency). Accept or ignore it.
- **Built for bad networks:** every action shows *Sending… → Confirmed* or *Failed*, and retries reuse the same
  idempotency key, so a flaky connection can never count a claim twice.

**For shelters (no account)**
- Each shelter gets a **secret magic link** to a simple Hindi-first page: "How many more do you need tonight?" Only a hash of
  the link's token is stored; the token stays in the URL fragment, so it never reaches server logs.

**For the coordinator (proof screen)**
- **Race test:** fires 20 (or 50) separate HTTP claims at the same bundle at the same instant. Result every time:
  **exactly 1 winner, 19 rejected, and every loser offered the nearest other bundle**, with server time per rejection in
  tens of milliseconds.
- **Audit:** replays every ledger event from zero and checks it against the live stock counters *and* the bundles
  themselves. A "simulate a bad write" button shows the audit catching a change that skipped the ledger.

### How the stock stays correct

- **One DynamoDB transaction per stock change** (`TransactWriteItems`): the bundle update is conditioned on its status and
  **version number** (optimistic locking), the stock counter is conditioned so it **can never go negative**, an
  **idempotency record** makes retries safe, and a **ledger event** is written in the same transaction. All or nothing.
- **Expiry three ways:** checked at claim time, a sweeper every minute, and DynamoDB **TTL + Streams** as a backstop. The
  release step only succeeds once, so the three paths can race safely.
- **Event-sourced ledger:** donation, claim, pickup, delivery, release and expiry are all events, so stock can be rebuilt
  and audited at any time.
- **46 automated tests** run against a real DynamoDB (DynamoDB Local): 50 parallel claims → exactly one winner; the same
  request retried 10 times in parallel → applied once; expiry racing a pickup → exactly one wins; ledger equals stock after
  every test.

## Where AWS fits

| AWS piece | How we use it |
|---|---|
| **Amazon DynamoDB** (single-table design) | All data: points, bundles, stock counters, claims, shelter needs, ledger, idempotency keys. Access patterns were designed first; two sparse GSIs. Conditional writes and `TransactWriteItems` are the concurrency guarantee. |
| **DynamoDB Streams + TTL** | A shelter's need change triggers the reroute logic; expired claim leases trigger the release backstop. |
| **AWS Lambda** (Node.js + TypeScript) | The API (one handler, plain routes with direct DynamoDB calls), the expiry sweeper, and the stream processor. |
| **AWS SDK for JavaScript v3** | Every database call, via `@aws-sdk/lib-dynamodb`. |
| **DynamoDB Local** (AWS's local DynamoDB) | Development, the demo and the concurrency test suite, so the guarantees are tested against real DynamoDB behaviour, not mocks. |
| **AWS CDK** | One stack defines the production setup: DynamoDB table with Streams and TTL, three Lambdas, **API Gateway** HTTP API with a JWT authorizer, **Amazon Cognito** sign-in for volunteers and a coordinators group, **EventBridge** schedule for the sweeper, and **AWS Amplify** hosting for the web app. |

**How it runs in this submission:** the app in the video runs on the laptop against DynamoDB Local, using exactly the same
handler code and SDK calls that run in Lambda. The CDK stack synthesizes cleanly and deploys with `npm run deploy`. We
couldn't complete a cloud deployment during the event because our AWS accounts, created through the new Builder ID
"Projects" sign-up, block DynamoDB and Lambda until the account is upgraded.

## AI tools used

- **Claude Code** (Anthropic): pair-programming throughout — design of the data model and concurrency approach, writing
  code and tests, debugging, the UI redesign and these docs. Every change was run, tested and reviewed by us.

## What we'd build next

Live GPS for reroute distances, push updates instead of polling, partial pickups and donor QR codes, a WhatsApp bot for
shelters, route batching for drivers, a nightly report with alerts, ledger snapshots exported to S3, and more languages
(Urdu, Punjabi).
