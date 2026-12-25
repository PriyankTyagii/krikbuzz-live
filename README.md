# Krikbuzz Live

An always-on cricket match centre where any claim can go to a **Third Umpire**. AI answers,
reconnects, picks and chat blocks are re-checked against the stored balls and come back
**Stands**, **Overturned** or **Umpire's call**.

One rule explains the whole system: **the stored balls are final.** The score, the replay, the
predictions and the AI all read from them. The AI is the on-field umpire — fast, sometimes wrong.
The stored balls are the third umpire.

- **Live link:** _(added in Phase 0 deploy)_
- **Self-test:** `/review` — runs the contest checklist from your own browser
- **Spec:** [SPEC.md](SPEC.md) · **Design:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Run it locally

Needs Node 26 (Node 25.2+ works) and a Postgres 16 database.

```bash
git clone https://github.com/PriyankTyagii/krikbuzz-live.git
cd krikbuzz-live
npm ci
cp .env.example .env          # then fill in DATABASE_URL and JWT_SECRET
npm run build                 # builds the web app into dist/
npm start                     # API, web app and sockets on http://localhost:3000
```

For development with hot reload, run the server and the Vite dev server side by side:

```bash
npm run dev        # terminal 1 — API and sockets on :3000
npm run dev:web    # terminal 2 — web app on :5173, proxying /api and /ws
```

Every variable is listed in [.env.example](.env.example). The app starts without any AI key; the
AI features fall back to their non-AI answers.

## Test logins

| Role | Email | Password |
| --- | --- | --- |
| Fan | tap **Continue as a demo fan** | no password needed |
| Admin | the `ADMIN_EMAIL` you set | the `ADMIN_PASSWORD` you set |

Watching needs no login at all: the app opens straight onto the live match. Predicting and
chatting need a fan, and one tap makes one.

The admin can bowl at most 12 extra balls a minute per match, so publishing the login does no harm.

## Tests

| Command | Checks |
| --- | --- |
| `npm test` | Rules, script, seals, stats, guard, moderation order |
| `npm run test:contract -- <url>` | Every required endpoint, including error codes |
| `npm run test:sockets` | Two instances, random drops, Redis killed, leader killed |
| `npm run load -- <url> --fans 50 --drop 10` | Arrival time of every ball on every client |
| `npm run eval` | 40 chat lines, 30 questions, 300 commentary lines, with real AI keys |

## Feature status

One row per ID in the spec's "Features" table.

| ID | Feature | Status |
| --- | --- | --- |
| M1.1-M1.5 | Auth, roles, limits, one-tap demo fan | code complete, untested on a live link |
| M2.1-M2.5 | Live feed, scoreboard, scorecard, filters | code complete, untested on a live link |
| M3.1-M3.5 | Realtime, reconnect, backoff, slow clients | code complete; replay logic proven by test |
| M4.1-M4.5 | Picks, locking, scoring, leaderboard | code complete, untested on a live link |
| M5.1-M5.4 | Chat, limit, moderation, review | code complete; moderation proven by eval |
| M6.1-M6.5 | Commentary, Ask, refusals, raw answer | code complete; guard and Ask proven by eval |
| M7.1-M7.5 | Responsive, states, keyboard, screen reader, contrast | code complete, not yet audited |
| B1 | Wicket alerts by Web Push | code complete, needs VAPID keys and a phone |
| B2 | Installable, opens offline with the last scorecard | code complete, untested in airplane mode |
| B3 | Voice Ask | code complete, needs Chrome on Android |
| R1 | Review an AI answer, re-added in SQL | code complete |
| R2 | Review a reconnect, compared over HTTP | code complete |
| R3 | Review a prediction, hashed in the browser | code complete; seal logic proven by test |
| R4 | Review a blocked message, second provider | code complete |
| R5 | `/review`, the eleven checks from the browser | code complete, untested on a live link |
| G1 | Two instances through Redis | code complete; test written, needs a database |
| G2 | Innings summary with three highlights | code complete |
| E1 | Unit, contract and socket tests in CI | **done** |
| E2 | README, ARCHITECTURE, .env.example | **done** |
| E3 | Daily check of the live link | **done**, needs the `LIVE_URL` variable set |

Nothing above has run against a deployed URL yet. The gates that need one are the contract
tests, the 50-fan load test and `/review`.

## AI usage log

Honest and complete, per the contest rules.

| Date | Tool | What it did | What I changed or checked myself |
| --- | --- | --- | --- |
| 25 Dec 2026 | Claude (chat) | Helped write `SPEC.md`: the architecture, the data model, the API contract and the phase plan. | Chose the feature set and the cut order. Ran the prototype numbers quoted in "Hard parts" myself before trusting them. |
| 25 Dec 2026 | Claude Code | Phase 0 scaffold: `package.json`, `tsconfig.json`, Express server with `/api/health`, React shell, design tokens, `Dockerfile`, CI workflow. | Verified every pinned dependency version resolves on npm. Checked `crypto.argon2` exists on the installed Node before accepting the spec's hashing plan. Decided health returns `ok` until a ball feed exists, rather than 503 from start-up with no clock running. |
| 25 Dec 2026 | Claude Code | `shared/`: scoring rules, the seeded game script, seals, and one stats function per Ask intent. | Checked the generator against the distribution the spec predicted before trusting it: 5,000 games give a first innings of 157 (spec said 156), 53% of chases won (54%), 238 balls (238) and buckets 32/44/25 (32/43/25). Corrected the name matcher to prefer the nearest surname and refuse a genuine tie, after a test showed it refusing a one-letter slip. |
| 25 Dec 2026 | Claude Code | `server/feed.ts` and the replay logic, with the Postgres reads injected so it is testable without a database. | Wrote the gate test first. 1,002 reconnects across two feeds with Redis dropping a third of its messages: 11,700 balls received, no gap, no repeat. |
| 25 Dec 2026 | Claude Code | The AI layer: one client for Gemini and Groq, the commentary guard, Ask intent routing, moderation. | Wrote `bank.json` by hand and read every line, as the spec requires; the script that drafts more deliberately does not write the file. Added a padded-spelling check to the word list after a smoke test showed "f u u u ck" getting through. Confirmed the word list does not block "killed it" or "murdered that ball". |
| 25 Dec 2026 | Claude Code | Every API route, the bowl transaction, the clock, the sockets, and the whole web app. | Caught and fixed two real bugs during review: the scorecard spread was overwriting the batting team code with the rows array, and `isWide()` was read during render so the layout never responded to a resize. Replaced a helper that accepted two different argument orders, since it could not be explained in an interview. |
| 25 Dec 2026 | Claude Code | Contract tests, the load test, the socket suite and the evals. | Investigated the eval's five "invented numbers" rather than changing the code: they were the running score at each fall of wicket, which is honest, so the test's allow-list was wrong. Corrected the 300-ball commentary test, which had been drawing from a single 217-ball game. |
