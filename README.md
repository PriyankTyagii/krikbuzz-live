# Krikbuzz Live

A live cricket match centre: ball-by-ball score, predictions, fan chat, AI commentary and
"Ask the match". Fans can also double-check the app itself: AI answers, reconnects, picks and
blocked messages are re-checked against the stored balls, with the result in plain words.

One rule explains the whole system: **the stored balls are final.** The score, the replay, the
predictions and the AI all read from them. The AI is the on-field umpire — fast, sometimes wrong.
The stored balls are the third umpire.

- **Live link:** https://krikbuzz-live-4w83.onrender.com
- **Pages:** `/` is the landing page (a 3D ground where you can bat an over), `/login` is sign-in, `/live` is the match centre
- **Self-test:** [/review](https://krikbuzz-live-4w83.onrender.com/review) — runs the contest checklist from your own browser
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
| Fan | `fan@krikbuzz.live` | `cover-drive-2026` |
| Admin | `admin@krikbuzz.live` | `iIyzzci4He/ovBfqpIYjqR0qZXgqRhTAmWOmjBoQrX8=` |

Watching needs no login, and making a pick creates a guest account on the first tap. Chat needs a
real account. A guest who later creates an account, by email or with Google, keeps
their picks and points.

"Continue with Google" uses Firebase Authentication. It appears once the four `FIREBASE_`
variables are set, Google is turned on in the Firebase project, and the live domain is in its
authorized domains. The server checks Google's signature itself and issues its own token.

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
| Extra | Google sign-in through Firebase | live: a real Google login works; server token checks proven by test |
| M1.1-M1.5 | Auth, roles, limits, guest accounts | live: contract tests pass, 35 of 35 |
| M2.1-M2.5 | Live feed, scoreboard, scorecard, filters | live: `/review` re-adds the score and agrees |
| M3.1-M3.5 | Realtime, reconnect, backoff, slow clients | live: 50 fans, slowest ball 120 to 604 ms over three runs, no gap or repeat |
| M4.1-M4.5 | Picks, locking, scoring, leaderboard | live: locking and double picks refused; scoring tested locally |
| M5.1-M5.4 | Chat, limit, moderation, second look | live: abuse gets 422, sixth message gets 429; Gemini moderates, with a word list behind it |
| M6.1-M6.5 | Commentary, Ask, refusals, raw answer | live with Gemini; written lines and keywords take over when the daily allowance is spent |
| M7.1-M7.5 | Responsive, states, keyboard, screen reader, contrast | checked at 390 px and 1280 px; keyboard and screen reader not yet audited |
| B1 | Wicket alerts by Web Push | live: real wicket alerts received in Chrome on Windows; not yet tried on a phone |
| B2 | Installable, opens offline with the last scorecard | live: the scorecard opens with the network cut off |
| B3 | Voice Ask | live: the button sends a spoken question, tested with simulated speech in Chrome |
| R1 | Review an AI answer, re-added in SQL | code complete |
| R2 | Review a reconnect, compared over HTTP | tested locally |
| R3 | Review a prediction, hashed in the browser | code complete; seal logic proven by test |
| R4 | Review a blocked message, second provider | code complete |
| R5 | `/review`, the eleven checks from the browser | live: 11 of 11 pass |
| G1 | Two instances through Redis | live: Redis carries the balls, with one server running. Two instances tested through the Postgres fallback, not yet through Redis |
| G2 | Innings summary with three highlights | code picks the facts, Gemini words them, and a guard keeps every figure with its player |
| E1 | Unit, contract and socket tests | pass locally, and the contract tests pass live. The GitHub Actions workflow is written, but GitHub has not started any run because of a billing lock on the account |
| E2 | README, ARCHITECTURE, .env.example | **done** |
| E3 | Daily check of the live link | workflow written; needs the billing lock cleared and the `LIVE_URL` variable set. An outside monitor calls `/api/health` every 5 minutes meanwhile |

"Live" means checked on the deployed URL on 27 Dec 2026. "Tested locally" means against a real
Postgres on one machine.

## What the AI writes

- **Commentary:** Gemini writes the ball-by-ball lines from each ball's own facts, eight overs at a
  time, while someone is watching. If a line is not ready, or the free daily allowance is spent, a
  ready-made line is used, so a ball never waits. Each ball says which it was, in `commentarySource`.
- **Ask the match:** the AI works out what is being asked. Code works out the answer from stored balls.
- **Chat checks:** the AI judges each message, with a word list behind it.
- **Innings summary:** code picks the facts, the AI words them, and a guard checks every figure.

## Hosting

[render.yaml](render.yaml) creates everything on Render's free plan: one web service and one
Postgres 16 database. Choose New, then Blueprint, and pick this repo.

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
| 27 Dec 2026 | Claude Code | First full run against a real database, and fixes for what it found: a repeated ball when reconnecting to an instance that was behind, chat messages lost when moderation finished out of order, a stalled clock while Redis was down, no recovery from a dropped database connection, Ask answering questions about other matches when no AI was available, and a wrong lock countdown for new visitors. Then rebuilt the interface: landing page, scoreboard, one-tap picks, live scorecard, Google sign-in, response compression and first-visit offline support. Then replaced the landing page with a three.js ground and a timing game, moved sign-in to its own page, fixed Google sign-in (the service worker was answering for Google's script), and put See more on every long list. Added a posed batter and bowler, sound made in the browser, chat bubbles, plain-language checks and India against Pakistan as the demo teams. Added regression tests. Added the Render setup, ran the tests on the live site, and fixed what they found: chat checks timing out too early, uncounted AI calls, and Ask answering about a real player when the model picked the wrong statistic. | Tested every screen, had chat require sign-in, reported the page scrolling by itself, and tested Google sign-in on the live site. |
