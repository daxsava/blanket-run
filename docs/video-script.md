# Blanket Run: 3-minute demo video script

**Rules this script is built around** (Winter Hacks): under 3:00, uploaded to YouTube as unlisted, judges see only the
video (no live demo), and **the video must show where AWS fits**. Target length: **2:50**.

**The one idea to land:** *the hard part is keeping stock right when everything happens at once, and we can prove it.*

---

## Before recording (10 minutes)

**Screens**
- **Laptop browser, two tabs:**
  - Tab A: `http://localhost:5173/admin` (coordinator console), browser full screen.
  - Tab B: the Charbagh shelter link from `.local/shelter-links.md`.
- **Phone view:** either your real phone on the same Wi-Fi at `http://<laptop-ip>:5173` (screen-record it with the phone's
  built-in recorder), or Chrome on the laptop with DevTools device mode (iPhone 12 Pro) at `http://localhost:5173`. Sign in
  as **Asha**, English.
- **VS Code** open on `packages/core/src/operations.ts` at **line 198** (the claim transaction) and
  `packages/infra/lib/stack.ts` in a second tab.
- **Terminal** in the project folder, font size large.

**Data**
1. Tab A → **Reset demo data** → **Yes, wipe and reseed**.
2. Click **⚡ Fire 20 claims at once** once to warm up (it puts the bundle back afterwards). Then **Reset demo data**
   again so the ledger starts clean.
3. Reload the phone view. Footer: **Simulate bad network** is **off**.
4. Tab B shows **Adult blanket: 40**.

**Recording**
- QuickTime → File → New Screen Recording (or OBS). Record the laptop screen and the mic.
- Hide notifications (Focus → Do Not Disturb). Close other tabs.
- Easiest workflow: record each scene separately, then join them in iMovie or CapCut. Re-take any scene that runs long.

---

## The script

Timings are targets. **SAY** is the voice-over; **SHOW** is what's on screen.

### Scene 1 · 0:00–0:20 · The problem
**SHOW:** Phone view, **Shelters** tab. Slowly scroll past the #1 Charbagh card with its urgency ring and chips.

**SAY:**
> "It's 10 degrees tonight in Lucknow. Volunteers collect donated blankets at four points and carry them to six night
> shelters. Today that runs on WhatsApp, and it breaks in three ways: two people grab the same bundle, a shelter's need
> changes while someone's already driving, and nobody trusts the stock count. Blanket Run fixes all three."

### Scene 2 · 0:20–0:45 · Coldest first, one-tap claim
**SHOW:** Point at a card's chips (*10°C tonight · 60 people · waiting 3h*). Switch to **Pick up** → Hazratganj → tap
**Claim** on an adult blanket bundle. It jumps to **My runs**: the countdown ring starts at 45:00.

**SAY:**
> "Shelters are ranked by tonight's real forecast from Open-Meteo, how many people are there and how long they've waited,
> and the app says why. One tap claims a bundle and holds it for 45 minutes. If nobody picks it up, it goes back to stock
> on its own."

**SHOW:** Under **Deliver to**, choose **Rain Basera, Charbagh Station** → tap **I picked it up**. Leave it on **My runs**.

### Scene 3 · 0:45–1:15 · Where AWS fits: the claim is one DynamoDB transaction
**SHOW:** VS Code, `operations.ts` around **line 198–250**. Slowly highlight:
`ConditionExpression: '#status = :available AND #version = :v'` → the stock update → the claim `Put` → the lease with
`ttl` → `ledger`.

**SAY:**
> "Here's where AWS does the heavy lifting. Every claim is one DynamoDB TransactWriteItems call using the AWS SDK. The
> bundle only changes if it's still available *and* at the exact version we read. That's optimistic locking. The stock
> counter can't go negative, a ledger event is written in the same transaction, and an idempotency key makes retries from a
> bad network count once. All or nothing."

**SHOW (2–3 s):** `packages/infra/lib/stack.ts` scrolling past the table, Lambdas, HTTP API, Cognito and Amplify.

**SAY:**
> "In production this runs on Lambda behind API Gateway, with Cognito sign-in and Amplify hosting, all defined in one CDK
> stack. In this video it runs locally on DynamoDB Local with the same handler code."

### Scene 4 · 1:15–1:50 · The race test
**SHOW:** Tab A (coordinator console). Click **⚡ Fire 20 claims at once**. Let the arena fill: one tile turns gold with
a crown, 19 turn red. Hover the scoreboard: **1 winner · 19 rejected · 19/19 got an alternative · ~50 ms**. Scroll to the
green **"Exactly one winner. No double-claim."**

**SAY:**
> "Now the hard part. Twenty volunteers tap Claim on the same bundle at the same instant: twenty separate requests, fired in
> random order. Exactly one wins, every time. The other nineteen are rejected in milliseconds, and each one is immediately
> offered the nearest bundle still available, so nobody drives across town for nothing. There's no lock server and no
> queue: DynamoDB's conditional write can only say yes once."

### Scene 5 · 1:50–2:25 · A shelter changes its need mid-route
**SHOW:** Tab B, the Charbagh shelter page.

**SAY:**
> "Shelters don't need an account. Each one gets a secret link, in Hindi by default."

**SHOW:** Tap the **हिंदी / English** toggle once to show Hindi, then back. Lower **Adult blanket 40 → 4** (type 4) →
**Save changes**.

**SAY:**
> "A truck just arrived, so Charbagh only needs four more. But Asha is already driving ten blankets there."

**SHOW:** Phone view, **My runs**: the glowing **Reroute suggested** card — *Charbagh Station → 1.6 km → Aminabad, still
needs 15*. Tap **Go to Night Shelter, Aminabad**, then **Delivered ✓**.

**SAY:**
> "The table's change stream triggers our reroute logic. It works out which loads are now surplus, and picks the best other
> shelter by remaining need, distance and tonight's cold. The volunteer decides with one tap."

### Scene 6 · 2:25–2:45 · The proof: the audit
**SHOW:** Tab A, **Audit** card: the green shield **"Stock matches the ledger"**. Click **Simulate a bad write**: the
shield turns red and shakes, one row goes red. Click **Undo bad write**: green again.

**SAY:**
> "Every stock change is an event. The audit replays all of them from zero and checks three independent counts: the live
> counter, the replayed ledger and the bundles themselves. Here's a bug that changes stock without an event, exactly what
> silently ruins a spreadsheet. Caught instantly."

### Scene 7 · 2:45–2:55 · Close
**SHOW:** Terminal: run `npm test` (or show a finished run) with **46 passed**. End on the phone **Pick up** screen with
the falling snow.

**SAY:**
> "Forty-six tests fire parallel claims at a real DynamoDB on every run. Blanket Run: the right blanket to the coldest
> shelter, and the numbers always add up."

---

## After recording

1. Trim to **under 3:00** (aim 2:50). Upload to YouTube → **Unlisted**. Title: *Blanket Run · Winter Hacks · AWS*.
2. Open the link in a private/incognito window to check it plays signed out.
3. Paste the link into [submission-writeup.md](submission-writeup.md) and the submission form.

## If something goes wrong while recording

| Problem | Fix |
|---|---|
| The reroute card doesn't appear within ~5 s | Tap another tab and back to **My runs** (it re-polls). Check the worker is running (`npm run dev` starts it). |
| Race shows 0 winners | The bundle was already claimed: press **Reset demo data** and try again. |
| Shelter page says the link isn't valid | A reseed issued new links; take the fresh one from `.local/shelter-links.md`. |
| Scene runs long | Cut the Hindi toggle and the CDK glimpse first; keep the race, reroute and audit. |
