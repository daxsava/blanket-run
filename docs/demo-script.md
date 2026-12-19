# Blanket Run: 3-minute judge demo

**The one idea to land:** *the hard part is keeping stock right when everything happens at once, and we can prove we do.*

## Before you go on (5 minutes, backstage)

| Screen | What's open |
|---|---|
| **Laptop, projected** | Tab 1: coordinator screen `/admin` · Tab 2: Charbagh shelter page (link from `.local/shelter-links.md`, or `-aws.md` when deployed) |
| **Phone, mirrored or held up** | Volunteer app, signed in as "Asha", English, on the **Pick up** tab |

1. `/admin` → **Reset demo data** → confirm. Fresh Lucknow stock, empty ledger, audit green.
2. Fire one race (**Fire 20 claims at once**) to warm the servers. It cleans up after itself.
3. Reload the phone. Check **Simulate bad network** is **off**.
4. Charbagh tab: adult blankets show **40**.
5. If Wi-Fi is shaky: run locally (`npm run dev`) and put the phone on the laptop's hotspot. Everything works offline
   except the live forecast (`WEATHER_MODE=fixed` in `.env` shows a fixed 6°C, marked with `*`).

## The script

### 0:00–0:25 · The story (laptop: phone screen, Shelters tab)

> "It's 8°C tonight in Lucknow. Volunteers collect donated blankets at four points and drive them to six night shelters.
> Today that runs on WhatsApp, and three things go wrong: two people grab the same bundle, a shelter's need changes while
> someone's already driving, and after a week nobody trusts the stock count."

Point at the Shelters tab: **"Ranked by urgency, with the reason: *9°C tonight · 25 people · waiting 8h*. That's the live
Open-Meteo forecast, the number of people and how long they've waited."**

### 0:25–0:55 · A live claim (phone)

1. **Pick up** tab → Hazratganj → **Claim** an adult blanket bundle (10).
2. Point out **Sending… → Confirmed** and the 45-minute countdown.

> "One tap. Behind it is a single DynamoDB transaction: it checks the bundle's version, takes the stock only if it can't
> go negative, records an idempotency key so a retry on a bad network can't count twice, and writes a ledger event, all or
> nothing."

3. **My runs** tab: under **Deliver to** choose **Rain Basera, Charbagh Station**, then tap **I picked it up**.
   Leave the phone on **My runs**.

### 0:55–1:35 · The race test (laptop, Tab 1)

Click **Fire 20 claims at once**.

> "Twenty volunteers tapping Claim on the same bundle at the same millisecond. Twenty separate requests; in AWS, twenty
> separate Lambdas."

Read the green box: **"1 winner · 19 rejected · 19 out of 19 offered an alternative · slowest rejection about 60 ms."**
Point at a rejected row: **"Every loser immediately gets the nearest bundle still available, not just an error."**

> "There's no lock server and no queue. DynamoDB's conditional write decides, and it can only say yes once."

### 1:35–2:20 · A shelter changes its need mid-route (laptop Tab 2 → phone)

1. Charbagh shelter page (Hindi by default; tap **English** if the judges prefer):
   > "Shelters don't need accounts. Each has a secret link; staff just answer *how many more do you need tonight?*"
2. Lower **adult blankets 40 → 4**, **Save**.
   > "A truck just arrived from elsewhere. But Asha is already driving 10 blankets there."
3. Phone, within a few seconds: the **Reroute suggested** card:
   *"Rain Basera, Charbagh Station now needs 6 fewer. Night Shelter, Aminabad still needs 15 · 1.6 km away."*
   > "The table's change stream triggered a Lambda that worked out which loads are now surplus. Earliest pickup keeps its
   > slot. It then picked the best other shelter by remaining need, distance and tonight's urgency. The volunteer decides."
4. Tap **Go to Night Shelter, Aminabad** → **Delivered**.

### 2:20–2:50 · The proof (laptop, Tab 1, Audit)

1. **Run audit**: all green.
   > "Every stock change is an event written in the same transaction as the stock update. The audit replays every event
   > from zero and compares it with live stock and with the bundles themselves. Three independent counts, all equal."
2. **Simulate a bad write**: one cell goes **red**.
   > "This is a bug that changes stock without an event, the thing that silently ruins a spreadsheet. We catch it
   > instantly." **Undo** → green.

### 2:50–3:00 · Close

> "Claims also expire after 45 minutes, released three independent ways, and the whole thing works in Hindi. Built on
> Lambda, DynamoDB, Streams, Cognito and Amplify, with tests that fire 50 parallel claims at a real database on every
> run. Blanket Run: the right blanket to the coldest shelter, and the numbers always add up."

## If something goes wrong

| Problem | Say / do |
|---|---|
| Reroute card is slow (>10 s) | "It polls every 3 seconds on a phone network." Switch to another tab and back (it re-polls). |
| Race shows a slow rejection (>1 s) | First race after a quiet spell hit cold starts: "that's Lambda waking up." Run it again (it warms first). |
| Wi-Fi dies | Switch to the local run on the hotspot; nothing in the script changes. |
| A judge asks "what if the network drops mid-claim?" | Phone footer → **Simulate bad network** → claim: shows *Retrying… → Confirmed (already saved)*, counted once. |
| A judge asks "how do you test this?" | `npm test`: 50 parallel claims → exactly 1 winner; 10 identical retries → applied once; expiry racing pickup → exactly one wins; ledger = stock after every test. |
| A judge asks about expiry | Set `CLAIM_TTL_SECONDS=60` before the demo and show a claim releasing itself with the red countdown. |

## Likely judge questions (one-line answers)

- **Why not a lock or a queue?** A conditional write is the lock, and it lives in the database, so no extra service can
  fail or drift.
- **Why one table?** Every screen is one query: a point and all its stock, alternatives for a rejected claim, expired
  claims for the sweeper. Access patterns came first ([data model](data-model.md)).
- **Why is TTL not enough for expiry?** DynamoDB TTL deletes "within a few days". We use it only as a backstop behind a
  claim-time check and a one-minute sweeper.
- **What stops a leaked shelter link?** It's a 256-bit secret kept out of server logs (URL fragment). Only its hash is
  stored, coordinators can rotate it, and the portal is rate-limited.
