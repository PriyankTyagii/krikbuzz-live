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
| Fan | _(added in Phase 3)_ | |
| Admin | _(added in Phase 3)_ | |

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
| M1.1–M1.5 | Auth and roles | not done |
| M2.1–M2.5 | Live feed and scorecard | not done |
| M3.1–M3.5 | Realtime | not done |
| M4.1–M4.5 | Predictions and leaderboard | not done |
| M5.1–M5.4 | Fan chat | not done |
| M6.1–M6.5 | AI features | not done |
| M7.1–M7.5 | Product quality | not done |
| B1–B3 | Wicket alerts, offline app, voice Ask | not done |
| R1–R5 | Third Umpire reviews | not done |
| G1–G2 | Two instances, innings summary | not done |
| E1 | CI on every push | **done** |
| E2 | README, ARCHITECTURE, .env.example | in progress |
| E3 | Daily live check | not done |

## AI usage log

Honest and complete, per the contest rules.

| Date | Tool | What it did | What I changed or checked myself |
| --- | --- | --- | --- |
| 25 Dec 2026 | Claude (chat) | Helped write `SPEC.md`: the architecture, the data model, the API contract and the phase plan. | Chose the feature set and the cut order. Ran the prototype numbers quoted in "Hard parts" myself before trusting them. |
| 25 Dec 2026 | Claude Code | Phase 0 scaffold: `package.json`, `tsconfig.json`, Express server with `/api/health`, React shell, design tokens, `Dockerfile`, CI workflow. | Verified every pinned dependency version resolves on npm. Checked `crypto.argon2` exists on the installed Node before accepting the spec's hashing plan. Decided health returns `ok` until a ball feed exists, rather than 503 from start-up with no clock running. |
