# Krikbuzz Live build spec

Dec 25, 2026 · @PRIYANK TYAGI

## Start here

Save this doc as `SPEC.md` in a new public repo, open Claude Code in that folder, and build one phase at a time. Submission closes Dec 27, 2026 at 11:59 PM IST. The [public rules page](https://acciojob.com/aiopen/rules) still showed the 26th on 24 December, so every mandatory feature must be live by the night of Dec 26, 2026.

1. Create a public GitHub repo and clone it. Judges read the commit history, so commit as you go and never change dates.
2. Save this doc as `SPEC.md` in the repo root.
3. Open accounts with Railway (hosting), Google AI Studio (Gemini key) and Groq (backup key). Keys go in `.env` and in Railway’s variables, never in the repo or in a chat.
4. Paste the prompt below into Claude Code.
5. After each phase, run its checks, read the code, commit and push. Then paste the next prompt from “Build phases”.

```text
Read SPEC.md end to end before writing any code. It is the source of truth.

First create CLAUDE.md with the rules below. Then build Phase 0 only.

- Build one phase at a time. Stop when its "done when" checks pass and show me the results.
- Keep every endpoint, field, status code and socket message exactly as written in "API contract".
- Write the test before the code for everything in "Hard parts".
- Commit after each working step with a plain message. Never rewrite history or change commit dates.
- Never commit secrets. Keep .env.example current.
- Do not add a dependency that is missing from "Tech stack" without asking me.
- Keep functions short and names plain. I have to explain every line in an interview.
- After each phase, update the AI usage log in README.md. Also write NOTES.md (git-ignored): what was
  built, which file to read first, what broke and the fix, and five interview questions with short answers.
- If the spec looks wrong or unclear, stop and ask me. Do not guess.
```

## What we are building

Krikbuzz Live is an always-on cricket match centre where a fan can send any claim to a **Third Umpire**. The app re-checks the claim against the stored balls and answers **Stands**, **Overturned** or **Umpire’s call**, like a DRS review.

One rule explains the whole system: **the stored balls are final.** The score, the replay, the predictions and the AI all read from them. The AI is the on-field umpire: fast, sometimes wrong. The stored balls are the third umpire.

### Where Review appears

| Review this | What the fan sees | Marks area |
| --- | --- | --- |
| An AI answer | The number added up again from the stored balls by separate code, with those balls listed | AI, 18 |
| A reconnect | “7 bowled while you were away. 7 received. In order. No repeats.” | Realtime, 20 |
| A prediction | The over was sealed with a hash before picks opened, and the seal still matches | Predictions, 15 |
| A blocked chat message | A second look with cricket context. One failed review per innings | Chat, 10 |
| The whole app | The contest checklist runs live, with 50 fans opened from the visitor’s own browser | Engineering, 15 |

### How it is scored

The project is half the total. The other half is an AI walkthrough of about 20 minutes: one attempt, camera on. Mandatory items count only if they work on the live link. Bonus features add up to 30 marks, more than any single core area.

### Order of importance

If time runs short, cut from the bottom.

1. Mandatory features M1 to M7, correct on the live link
2. The link staying up until 31 January with nobody watching it
3. Bonus: wicket alerts, offline scorecard, voice Ask
4. Review in all five places
5. Innings summary, then two server instances with Redis

### Ground rules

- All teams and players are fictional. The model then has no real statistics to leak, and a question about a real player is easy to refuse.
- Watching needs no login. Predicting and chatting do.
- Do not build real-match data feeds, password-reset emails, betting, 3D stadiums or celebrity commentators. They cost time and score nothing.

## Tech stack

One TypeScript codebase, one Node process that serves the web app, the API and the sockets, and one Postgres database. Redis comes last, for the second instance. These versions were installed, type-checked and built together on 25 December 2026.

| Part | Choice | Why |
| --- | --- | --- |
| Runtime | Node 26 LTS | Runs `.ts` files directly, so the server needs no build step. Argon2id password hashing is built in |
| Language | TypeScript 7, strict | One set of types for server, browser and tests |
| Web | React 19, Vite 8, plain CSS with tokens | Small bundle and nothing hidden |
| API | Express 5, `helmet` | Easy to explain. Errors in async routes are caught |
| Sockets | `ws` 8 | The contract needs a plain WebSocket. Socket.IO uses its own protocol, so the judges’ client could not connect |
| Database | PostgreSQL 16 or newer, `pg` 8, plain SQL | Locks, unique keys and transactions do the hard work. No ORM |
| Second instance | Redis, `redis` 6 | Fast messages between instances. The app stays correct without it |
| Validation | Zod 4 | Checks every request body and every AI reply |
| Login tokens | `jose` 6, HS256, 7 days | Small and typed |
| AI | Gemini `gemini-3.5-flash-lite`, then Groq `openai/gpt-oss-20b`, called with `fetch` | Both take the same OpenAI-style request, so one file covers both. No AI SDKs |
| Chat word list | `obscenity` plus a short Hinglish list | Used only when the AI is unavailable |
| Push | `web-push` 4 | Standard Web Push |
| Font | `@fontsource-variable/archivo` 5 | Self-hosted, so it works offline |
| Tests | Vitest 5 | Unit, contract and socket tests |
| Hosting | Railway, Singapore region, Dockerfile | Always on. App, Postgres and Redis in one project |

```bash
npm i express@5 helmet ws@8 pg@8 redis@6 zod@4 jose@6 web-push@4 obscenity react@19 react-dom@19 @fontsource-variable/archivo@5
npm i -D typescript@7 vite@8 @vitejs/plugin-react@6 vitest@5 @types/node@26 @types/express@5 @types/ws@8 @types/pg@8 @types/web-push@3 @types/react@19 @types/react-dom@19
```

Five set-up details are easy to get wrong:

- `package.json` has `"type": "module"` and `"imports": { "#shared/*": "./shared/*" }`. Node, Vite and Vitest all understand it.
- `tsconfig.json` sets `strict`, `noEmit`, `erasableSyntaxOnly`, `allowImportingTsExtensions` and `verbatimModuleSyntax`, with `"module": "preserve"` and `"moduleResolution": "bundler"`. Local imports end in `.ts`.
- No enums and no parameter properties. Node strips types; it does not compile them.
- Do not create `railway.json` or `railway.toml`. New Railway services [cannot use them](https://docs.railway.com/config-as-code). Use the service settings.

* Build the web app with `vite build web --outDir ../dist --emptyOutDir`. Express serves `dist/`, the API and the sockets on one port, so there is no CORS to set up.

## Architecture

One instance bowls, every instance listens, and Postgres has the final word.

```mermaid
flowchart TB
  fans["Fans on phones and browsers<br/>each remembers the last ball it received"]
  subgraph A["Instance A, the leader"]
    feedA["Feed and sockets<br/>last 600 balls, one cursor per fan"]
    clockA["Ball clock<br/>every 2.5 seconds"]
    apiA["API<br/>picks, chat, ask"]
  end
  subgraph B["Instance B, on standby"]
    feedB["Feed and sockets<br/>last 600 balls, one cursor per fan"]
    clockB["Ball clock<br/>takes over if A dies"]
    apiB["API<br/>picks, chat, ask"]
  end
  pg[("Postgres<br/>every ball, pick and message")]
  redis["Redis<br/>announces new balls"]
  ai["AI: Gemini, then Groq<br/>writes ahead, reads questions"]
  clockA -->|1 store| pg
  clockA -->|2 announce| redis
  redis -->|3 hear| feedA
  redis -->|3 hear| feedB
  feedA -->|4 send what each fan is missing| fans
  feedB -->|4 send| fans
  feedA -.->|every 400 ms: missed anything?| pg
  feedB -.-> pg
  apiA --> ai
  apiB --> ai
```

Fans on phones and browsers · each remembers the last ball it received\
Instance A, the leader\
Instance B, on standby\
Feed and sockets · last 600 balls, one cursor per fan\
Feed and sockets · last 600 balls, one cursor per fan\
Ball clock · every 2.5 seconds\
API · picks, chat, ask\
Ball clock · takes over if A dies\
API · picks, chat, ask\
Postgres · every ball, pick and message\
Redis · announces new balls\
AI: Gemini, then Groq · writes ahead, reads questions\
1 store\
2 announce\
3 both hear it\
4 send each fan what it is missing

Dashed lines are the safety net: every 400 ms each feed asks Postgres for anything it missed. Both APIs can call the AI, but no ball ever waits for it.

### How a ball travels

1. The leader’s clock wakes every 2.5 seconds and takes the next ball from the game script.
2. One transaction stores the ball with `seq = last_seq + 1`, closes or settles an over when needed, and moves the match on.
3. After the commit, the leader adds the ball to its own feed and publishes it on Redis.
4. Every instance adds the ball to its feed, which is the last 600 balls held in memory. It then sends the ball to each fan whose cursor is behind it.
5. Every 400 ms each instance also asks Postgres for `last_seq`. If it is behind, it reads the missing balls and sends them in order.

Redis makes it fast. Postgres makes it correct.

### Three decisions to defend

- **One writer.** Only the instance holding a Postgres advisory lock bowls. If it dies, the lock frees itself and the other instance carries on. If two ever tried, the primary key `(match_id, seq)` would stop the second.
- **The game is scripted before its first ball.** A seed produces the whole game. That lets the AI write lines ahead without slowing the feed, and lets each over be sealed before picks open. No endpoint may ever return a seed, an unbowled ball, or the salt of an over that has not ended.
- **The AI never sits in the path of a ball.** Every AI feature has a non-AI answer ready.

### Folders

```text
shared/            used by server and browser
  rules.ts         score a ball, over labels, buckets, points, scorecard
  generate.ts      seed in, full game script out
  seal.ts          the exact text that gets hashed
  stats.ts         one function per question "Ask" can answer
  types.ts         API and socket types
server/
  index.ts         start in order, shut down cleanly
  db.ts            pools, migrations, transaction helper
  migrations/      001_init.sql
  clock.ts         leader lock and the 2.5 second tick
  bowl.ts          the transaction that bowls one ball
  feed.ts          last 600 balls, fan cursors, catch-up
  bus.ts           Redis publish and subscribe, or in-memory
  sockets.ts       /ws upgrade, heartbeat, slow clients
  routes/          auth, matches, predictions, chat, ask, reviews, push, status
  ai/              llm.ts, guard.ts, commentary.ts, bank.json, ask.ts, moderate.ts, summary.ts
web/
  index.html  main.tsx  App.tsx  tokens.css  public/sw.js
  match/  predict/  chat/  ask/  umpire/  review-app/
scripts/           write-bank.ts, loadtest.ts, make-vapid.ts
test/              unit, contract, sockets, evals
Dockerfile  docker-compose.yml  .env.example  README.md  ARCHITECTURE.md
```

## API contract

The judges’ tests call the endpoints in the first table. Never rename a path or a field in it.

### Required endpoints

| Endpoint | Who | Sends | Returns | Errors |
| --- | --- | --- | --- | --- |
| `GET /api/health` | anyone |  | 200 `{"status":"ok"}` | 503 if this instance has seen no new ball for 60 s |
| `POST /api/auth/signup` | anyone | `{email, password, name}` | 201 `{token, user}` | 400, 409 `email_taken`, 429 |
| `POST /api/auth/login` | anyone | `{email, password}` | 200 `{token, user}` | 401 `wrong_login`, 429 |
| `GET /api/matches` | anyone |  | 200 `{matches}` |  |
| `GET /api/matches/:id/balls?since=` | anyone |  | 200 `{balls, latestSeq}` | 404 |
| `WS /ws?matchId=&since=` | anyone |  | `hello`, missed balls in order, then live balls | 404 for an unknown match |
| `POST /api/matches/:id/predictions` | fan | `{innings, over, bucket}` | 201 `{prediction}` | 400, 401, 404, 409 `already_predicted`, `over_locked` or `over_not_open` |
| `GET /api/matches/:id/leaderboard` | anyone |  | 200 `{leaderboard}` | 404 |
| `POST /api/matches/:id/chat` | fan | `{text}` | 201 `{message}` | 400, 401, 422 `blocked`, 429 `slow_down` with `Retry-After` |
| `POST /api/matches/:id/ask` | anyone | `{question}` | 200 `{answer, refused, askId, asOf, seqs}` | 400, 429 |
| `POST /api/matches/:id/simulate` | admin | `{balls}`, 1 to 6, default 1 | 200 `{bowled, latestSeq}` | 401, 403, 404, 429 |

### Extra endpoints

| Endpoint | What it is for |
| --- | --- |
| `POST /api/auth/guest` | One-tap fan account for visitors. Returns `{token, user}` |
| `GET /api/auth/me` | The signed-in user |
| `GET /api/matches/:id` | Score, this over, the next over with its seal, last five results |
| `GET /api/matches/:id/scorecard` | Batting, bowling, extras, fall of wickets |
| `GET /api/matches/:id/predictions/me` | My last 20 picks with points |
| `GET /api/matches/:id/overs?gameNo=&innings=&over=` | The seal. Once the over has ended, also salt, codes, runs and bucket |
| `GET /api/matches/:id/chat?before=` | 50 older messages |
| `POST /api/matches/:id/ask/raw` | The AI adds up the balls alone. The answer is marked unchecked |
| `POST /api/reviews` | `{kind: "answer", askId}` or `{kind: "chat", messageId}`. Returns a Review |
| `GET /api/push/key`, `POST` and `DELETE /api/push/subscribe` | Wicket alerts |
| `GET /api/status` | Instance name, leader or not, latest seq, serverTime, fans, AI calls left today |

### Rules

- Every error is `{"error": "code", "message": "plain words"}`. Tokens travel as `Authorization: Bearer <token>`.
- `over` counts from 1, as on TV. `label` is the scorer’s form, such as “14.3”. Balls, picks and seals all count overs the same way.
- `/balls?since=` returns every ball after that number, from the last 600 (two full games, 25 minutes). An older number starts at the oldest of the 600, so `since=0` never returns a million rows.
- On the socket, a missing or invalid `since` means “from now”. So does a number higher than any ball stored.
- `leaderboard` takes `?scope=all` (default) or `?scope=game`. Test accounts are left out.
- Two matches exist. `demo` never stops. `nets` is a practice match with no clock: an admin bowls it by hand, and the self-test uses its chat room.

* `simulate` bowls at most 12 extra balls a minute per match, then returns 429.
* Per person, or per IP when signed out: `ask` 10 a minute, `ask/raw` 3 a minute.

### Socket messages

| `type` | When | Fields |
| --- | --- | --- |
| `hello` | First message | `matchId, latestSeq, from, skipped, instance` |
| `ball` | Every delivery | Shown below |
| `over` | An over opens, locks, is scored or is void | `event, gameNo, innings, over, seal`, and after the over `runs, bucket, salt, codes` |
| `leaderboard` | An over has been scored | `top` (ten rows) |
| `chat` | Every 300 ms if there are new messages | `messages` |
| `innings` | An innings summary is ready | `gameNo, innings, summary, highlights, source` |
| `fans` | Every 5 seconds | `count` |

```json
{
  "type": "ball", "matchId": "demo", "seq": 5121, "gameNo": 22,
  "innings": 1, "over": 15, "label": "14.3", "legal": true,
  "batter": "…", "nonStriker": "…", "bowler": "…",
  "runsBat": 4, "extras": 0, "extraType": null, "runs": 4, "wicket": null,
  "shot": "cover drive", "zone": "cover", "length": "full", "line": "outside off",
  "commentary": "…", "commentarySource": "ai",
  "score": { "batting": "KON", "runs": 118, "wickets": 3, "overs": "14.3", "runRate": 8.14, "target": null, "need": null },
  "ts": 1798190400000
}
```

## Data model

Thirteen tables, and the balls table is the one that matters. This migration runs as written on Postgres 16.

```sql
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,                 -- always stored in lower case
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  kind          text NOT NULL DEFAULT 'member' CHECK (kind IN ('member', 'guest', 'test')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE matches (
  id           text PRIMARY KEY,                      -- 'demo' or 'nets'
  name         text NOT NULL,
  autoplay     boolean NOT NULL DEFAULT false,        -- true only for 'demo'
  last_seq     bigint NOT NULL DEFAULT 0,             -- never goes back, even when a new game starts
  game_no      int NOT NULL DEFAULT 1,
  next_ball    int NOT NULL DEFAULT 0,                -- position in the current script
  open_game    int NOT NULL DEFAULT 1,                -- these three name the one over
  open_innings smallint NOT NULL DEFAULT 1,           -- that fans can predict now
  open_over    smallint NOT NULL DEFAULT 1
);

CREATE TABLE games (
  match_id text NOT NULL REFERENCES matches,
  game_no  int NOT NULL,
  seed     text NOT NULL,                             -- secret until the game ends
  team_a   text NOT NULL,
  team_b   text NOT NULL,
  result   text,
  ended_at timestamptz,
  PRIMARY KEY (match_id, game_no)
);

CREATE TABLE overs (
  match_id text NOT NULL, game_no int NOT NULL, innings smallint NOT NULL, over smallint NOT NULL,
  seal     text NOT NULL,                             -- public before picks open
  salt     text NOT NULL,                             -- secret until the over ends
  codes    text NOT NULL,                             -- '1,0,4,W,wd1,6,2' or 'not-bowled', secret until then
  ended    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (match_id, game_no, innings, over)
);

CREATE TABLE balls (
  match_id text NOT NULL, seq bigint NOT NULL,
  game_no int NOT NULL, innings smallint NOT NULL, over smallint NOT NULL,
  label text NOT NULL, legal boolean NOT NULL,
  batter text NOT NULL, non_striker text NOT NULL, bowler text NOT NULL,
  runs_bat smallint NOT NULL, extras smallint NOT NULL,
  extra_type text CHECK (extra_type IN ('wide', 'noball', 'bye', 'legbye')),
  runs smallint GENERATED ALWAYS AS (runs_bat + extras) STORED,
  wicket_kind text, player_out text, fielder text,
  shot text, zone text, length text, line text,
  total_runs smallint NOT NULL, total_wickets smallint NOT NULL, total_legal smallint NOT NULL,
  target smallint,
  commentary text NOT NULL,
  commentary_source text NOT NULL CHECK (commentary_source IN ('ai', 'bank')),
  bowled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (match_id, seq)                         -- two leaders can never write the same ball
);
CREATE INDEX balls_by_over ON balls (match_id, game_no, innings, over);

CREATE TABLE ai_lines (                               -- written up to three overs ahead, never sent early
  match_id text NOT NULL, game_no int NOT NULL, ball_index int NOT NULL, line text NOT NULL,
  PRIMARY KEY (match_id, game_no, ball_index)
);

CREATE TABLE predictions (
  match_id text NOT NULL, game_no int NOT NULL, innings smallint NOT NULL, over smallint NOT NULL,
  user_id  uuid NOT NULL REFERENCES users,
  bucket   text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  status   text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scored', 'void')),
  points   smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, game_no, innings, over, user_id)  -- one pick per fan per over
);
CREATE INDEX predictions_by_user ON predictions (match_id, user_id);

CREATE TABLE chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches, game_no int NOT NULL, innings smallint NOT NULL,
  user_id uuid NOT NULL REFERENCES users,
  text    text NOT NULL,
  status  text NOT NULL DEFAULT 'checking' CHECK (status IN ('checking', 'posted', 'blocked')),
  reason text, checked_by text,
  review  text CHECK (review IN ('stands', 'overturned')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX chat_limit ON chat_messages (user_id, created_at DESC);
CREATE INDEX chat_room ON chat_messages (match_id, id DESC) WHERE status = 'posted';

CREATE TABLE asks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id text NOT NULL, game_no int NOT NULL, as_of_seq bigint NOT NULL,
  question text NOT NULL, intent text NOT NULL, slots jsonb NOT NULL DEFAULT '{}',
  answer text NOT NULL, value numeric, raw boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE innings_summaries (
  match_id text NOT NULL, game_no int NOT NULL, innings smallint NOT NULL,
  summary text NOT NULL, highlights jsonb NOT NULL, source text NOT NULL,
  PRIMARY KEY (match_id, game_no, innings)
);

CREATE TABLE ai_calls (                               -- the daily budget
  day date NOT NULL, provider text NOT NULL, purpose text NOT NULL, calls int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, provider, purpose)
);
CREATE TABLE ai_cache (key text PRIMARY KEY, value jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY, match_id text NOT NULL REFERENCES matches, user_id uuid REFERENCES users,
  keys jsonb NOT NULL, mode text NOT NULL CHECK (mode IN ('next', 'every')),
  last_sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
```

- The game number is part of the prediction key. Without it, a fan who picked over 5 in one game could never pick over 5 again.
- Balls take about 350 MB by 31 January, so nothing needs deleting.
- At start-up the server runs new migrations inside an advisory lock. It then adds `demo`, `nets` and the admin account if they are missing.

## Features

Every feature has an ID and a test for “done”. M is mandatory, B is bonus, R is the Third Umpire, G is good to have, E is engineering.

### M1 Auth and roles (10 marks)

| ID | Build | Done when |
| --- | --- | --- |
| M1.1 | Sign up with email, password (8 or more characters) and name | The same email in a different letter case returns 409 |
| M1.2 | Log in. A wrong email and a wrong password get the same 401 and take the same time | Contract test passes |
| M1.3 | Roles live on the server. A `role` sent at sign-up is ignored. The admin comes only from `ADMIN_EMAIL`. Admin routes read the role from the database, not the token | `simulate`: no token 401, fan 403, admin 200 |
| M1.4 | Limits: 10 failed logins per email in 15 minutes, and 200 sign-ups per IP per hour | 50 sign-ups at once from one IP all succeed, as the judges may do this |
| M1.5 | “Continue as a demo fan” with one tap and no form | A visitor can make a pick within two taps |

### M2 Live feed and scorecard (12 marks)

| ID | Build | Done when |
| --- | --- | --- |
| M2.1 | `demo` bowls every 2.5 seconds, forever, with no longer break between overs, innings or games | In 10 minutes no gap between balls reaches 3 seconds |
| M2.2 | `seq` rises by exactly 1 and never restarts when a new game begins | 600 stored balls have no gap across a game change |
| M2.3 | Scoreboard: runs, wickets, overs, run rate. In a chase, also target, runs needed and required rate | Adding up the balls gives the same score at every ball of 1,000 games |
| M2.4 | Scorecard: batting, bowling, extras, fall of wickets, current partnership | Batting runs plus extras equal the total in every test game |
| M2.5 | Ball-by-ball feed with a “this over” strip and filters: all, wickets, boundaries | Filters keep working while balls arrive |

### M3 Realtime (20 marks)

| ID | Build | Done when |
| --- | --- | --- |
| M3.1 | Every ball reaches every fan | 50 clients on the live link get every ball within 1 second |
| M3.2 | Reconnect with `since`: missed balls in order, then live balls | 1,000 random reconnects across two instances show no gap and no repeat |
| M3.3 | The browser reconnects by itself after 0.5, 1, 2, 4, then 8 seconds, plus random jitter. It ignores a `seq` it already has and reconnects if it sees a gap | It recovers from a server restart |
| M3.4 | A “Lose network” switch in the header. Turning it back on fills in the missed balls and shows “Caught up: 7 balls” | A visitor can do it in two taps |
| M3.5 | Ping every 25 seconds. Drop a client with more than 1 MB waiting; it reconnects and catches up | One stalled client never slows the others |

### M4 Predictions and leaderboard (15 marks)

| ID | Build | Done when |
| --- | --- | --- |
| M4.1 | Three large buttons for the next over, with a countdown of balls until it locks | Easy to use with one thumb at 360 px |
| M4.2 | Locks when the over’s first ball is bowled. One pick per fan per over | 300 fans racing the first ball store no late pick. 20 identical picks at once store one |
| M4.3 | Scored in the transaction that stores the over’s last ball: 10 for the right bucket, 3 for a neighbouring one, otherwise 0. Extras count as runs | Points match the stored balls for every pick |
| M4.4 | Live leaderboard: all time and this game. My own row always shows | It moves within 1 second of the over ending |
| M4.5 | My picks, each with its result and a Review button | Picks for overs never bowled are labelled void, not scored |

### M5 Fan chat (10 marks)

| ID | Build | Done when |
| --- | --- | --- |
| M5.1 | Realtime chat per match, 1 to 280 characters | A message reaches another phone within 1 second of being approved |
| M5.2 | 5 messages per 10 seconds, counted before moderation | Ten sent at once: five accepted, five get 429 |
| M5.3 | AI moderation in English, Hindi and Hinglish. A blocked message returns 422 and nobody else sees it | On 40 test lines, every abusive line is blocked and at most one clean line is |
| M5.4 | A blocked fan can ask for a review | See R4 |

### M6 AI features (18 marks)

| ID | Build | Done when |
| --- | --- | --- |
| M6.1 | One AI-written line for every ball, from that ball’s data only | 300 balls in a row pass the number and name check |
| M6.2 | The feed never waits for the AI | With every AI key removed, balls still arrive on time and still have lines |
| M6.3 | “Ask the match” answers from stored balls. Questions may be in Hindi or Hinglish | On 30 test questions, at least 28 get the right answer or the right refusal, and no number is invented |
| M6.4 | It refuses what the data cannot answer: real players, other matches, opinions, weather, who will win | “How many runs did Virat Kohli score?” is refused |
| M6.5 | “Let the AI add it up”: the raw model answers alone, marked unchecked, and the Third Umpire checks it | It shows Stands or Overturned honestly, whichever it is |

### M7 Product quality

| ID | Build | Done when |
| --- | --- | --- |
| M7.1 | Works from a 360 px phone to a desktop | No sideways scroll at 360 px |
| M7.2 | Loading, empty, error and offline states on every panel | Each state can be forced with a URL flag in development |
| M7.3 | Keyboard: everything reachable, focus visible, Esc closes the review screen | The full flow works without a mouse |
| M7.4 | Screen reader: a polite live region announces wickets, boundaries and the end of each over. A setting reads every ball | Checked once with a real screen reader |
| M7.5 | Colour is never the only signal, contrast is 4.5:1 or better, reduced motion is respected | An automated accessibility check reports no errors |

### B Bonus (up to 30 marks)

| ID | Build | Done when |
| --- | --- | --- |
| B1 | Wicket alerts by Web Push: “next wicket” (default) or “every wicket”, at most one every two minutes. On iPhone, ask the fan to add the app to the Home Screen first | A locked phone shows the alert at the next wicket |
| B2 | Installable app that opens offline with the last scorecard and its time | In airplane mode the reopened app shows the scorecard |
| B3 | Voice Ask: speak the question, hear the answer. Hide the button where the browser has no speech recognition | Works in Chrome on Android |

### R Third Umpire

| ID | Build | Done when |
| --- | --- | --- |
| R1 | Review an AI answer. The server adds it up again in SQL, using only balls up to the moment of the answer, and returns the balls it used | A wrong stored value comes back Overturned with the right number |
| R2 | Review a reconnect. The browser fetches the same balls over HTTP and compares them with what the socket delivered | Removing one ball in a test shows Overturned |
| R3 | Review a prediction. The browser hashes the revealed over itself and compares it with the seal it was given before the over | Changing one ball in a test shows Overturned |
| R4 | Review a blocked message. The other AI provider looks again, with cricket context. Overturned posts it and keeps the review. Stands uses up the one review for that innings. No AI available means Umpire’s call: still blocked, review kept | Tests cover all three outcomes |
| R5 | Review the whole app at `/review`, which runs the checks below from the visitor’s browser | Every check is green on the live link, from a phone |

The `/review` page runs these in order:

1. Health returns ok.
2. Sign up and log in work.
3. A fan is refused `simulate`.
4. The last 600 balls have no gap.
5. The score added up in the browser matches the server’s.
6. 50 sockets each get every ball within 1 second. Open them all first, then start timing.
7. Ten of them drop, miss at least two balls and return with no gap and no repeat.
8. A second pick for the same over is refused, and so is a pick for the current over.
9. In `nets`, an abusive message gets 422 and a sixth message gets 429.
10. “Who is the top scorer?” matches the browser’s own sum, and a question about a real player is refused.
11. The last finished over matches its seal.

Emails ending in `@review.test` get the kind `test` and stay off the leaderboards.

### G Good to have

| ID | Build | Done when |
| --- | --- | --- |
| G1 | Two instances sharing balls and chat through Redis | Both replicas are live, and killing Redis loses no ball |
| G2 | An innings summary with three highlights. Code picks the facts, the AI words them | It appears within 10 seconds of an innings ending and passes the number check |

### E Engineering (15 marks)

| ID | Build | Done when |
| --- | --- | --- |
| E1 | Unit, contract and socket tests on every push | GitHub Actions is green |
| E2 | README.md, ARCHITECTURE.md and .env.example | The checklist in “Submission” is ticked |
| E3 | A daily check of the live link from GitHub Actions | A failed run sends you an email |

## Hard parts

This is the logic that usually goes wrong. The parts marked “tested” were run as a prototype on 25 December with two server processes, Postgres 16 and Redis on one machine.

| Prototype test | Result |
| --- | --- |
| 2,089 reconnects between two instances, with Redis down for 7 seconds | 32,551 balls received, none missed, none repeated |
| 24,407 picks racing the start of an over | None late. A check-then-insert version let 140 late picks in |
| Leader process killed | The other instance bowled the next ball in about 0.6 seconds |
| Ten chat messages at once from one fan | Exactly five accepted. Without the lock, up to ten |
| 1,000 fans on one instance | 99% of balls arrived within 36 ms |

These are local numbers. Do not quote them as your own; measure your live link.

### Scoring rules

- A wide or a no-ball adds 1 run and is not a legal ball. Byes and leg byes are legal balls and do not count to the batter.
- Overs come from legal balls only: 87 legal balls is “14.3”. After the sixth legal ball the scoreboard says “15.0”, while that ball’s own label is “14.6”. A wide takes the label of the ball that has to be bowled again.
- Run rate is runs ÷ legal balls × 6, to two decimals, and 0.00 before the first legal ball.
- Batters swap ends on odd runs and at the end of an over. The new batter replaces the one who is out.
- A bowler is charged for runs off the bat, wides and no-balls, but not byes or leg byes. A run-out is not the bowler’s wicket. A maiden is a full over with nothing charged.
- An innings ends after 20 overs, at 10 wickets, or when the target is passed. Equal scores are a tie.

### Game script (tested)

`generateGame(seed)` returns the whole game. Write a small seeded random function in `shared/`, so one seed always gives the same game.

| Overs | Dot | 1 | 2 | 3 | 4 | 6 | Wicket |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 to 6 | 42% | 30% | 5% | 0.5% | 13.5% | 4.5% | 4.5% |
| 7 to 15 | 33% | 43% | 6.5% | 0.5% | 8.5% | 4% | 4.5% |
| 16 to 20 | 28% | 35% | 8% | 0.5% | 11.5% | 8.5% | 8.5% |

- Roll extras first: 3.5% wide (5% in overs 16 to 20), 0.5% no-ball, 1.5% bye or leg bye. Then use the table.
- Batting skill is 1.08 for the first five batters, 0.95 for the next two and 0.65 for the rest. Multiply fours and sixes by it and divide wickets by it.
- In a chase, multiply fours, sixes and wickets by 1.35 when the required rate is above 11, by 1.15 above 9, and by 0.85 below 6.
- Use six bowlers. Each over goes to the one with the fewest overs who did not bowl the last over. The limit is four each.
- Over 5,000 games this broke no rule. It gave an average first innings of 156, 54% of chases won, 238 balls and about 10 minutes a game, and buckets split 32%, 43% and 25%.
- Give each ball a shot, zone, length and line from a closed list in `shared/situations.ts`, so the commentary has something true to describe.

### Bowling one ball (tested)

This is one transaction, on a database connection that only the clock uses, so a rush of picks cannot starve it.

1. Lock the match row: `SELECT * FROM matches WHERE id = $1 FOR UPDATE`.
2. If the ball starts an over, move `open_game`, `open_innings` and `open_over` to the next over. After over 20 of innings 1 that is innings 2, over 1. After over 20 of innings 2 it is over 1 of the next game.
3. Insert the ball with `seq = last_seq + 1`.
4. If the ball ends an over, score its picks and mark the over ended.
5. If the innings ended early, set picks for overs that will never be bowled to `void`, mark those overs ended, and move the open over on.
6. Update `matches`, commit, then publish.

Create the next game’s script and seals while the current game is on, so its first over can be predicted. During an over that will end the chase, still offer the next over, because hiding it would leak the result. `simulate` calls this same function, so it works on any instance.

### Locking an over (tested)

Check and insert in one statement. `FOR SHARE` makes a pick and the first ball queue for the same row, so one always comes first.

```sql
INSERT INTO predictions (match_id, game_no, innings, over, user_id, bucket)
SELECT m.id, m.open_game, m.open_innings, m.open_over, $4, $5
FROM matches m
WHERE m.id = $1 AND m.open_innings = $2 AND m.open_over = $3
FOR SHARE OF m
ON CONFLICT DO NOTHING
RETURNING game_no, innings, over, bucket;
```

No row back means 409. Read the open over again to choose the code: the same over means `already_predicted`, an earlier one `over_locked`, a later one `over_not_open`.

### Replay without gaps or repeats (tested)

```ts
// One feed per match per instance. `cursor` is the last ball this fan was sent.
function send(fan: Fan, ball: Ball, text: string) {
  if (ball.seq <= fan.cursor || fan.ws.readyState !== WebSocket.OPEN) return;
  fan.cursor = ball.seq;
  fan.ws.send(text);
}

function append(ball: Ball) {                 // only ever called with last + 1
  feed.recent.push(ball);
  if (feed.recent.length > 600) feed.recent.shift();
  feed.last = ball.seq;
  const text = JSON.stringify(ball);          // once, not once per fan
  for (const fan of feed.fans) send(fan, ball, text);
}

function hear(seq: number, ball?: Ball) {     // from Redis, or from the 400 ms check
  if (seq <= feed.last) return;
  if (ball && seq === feed.last + 1 && !feed.catching) append(ball);
  else void catchUp();                        // a gap: read the missing balls from Postgres
}

function join(ws: WebSocket, since: number) { // no await in here, so no ball can slip in between
  const fan = { ws, cursor: since };
  for (const ball of feed.recent) send(fan, ball, JSON.stringify(ball));
  feed.fans.add(fan);
}
```

- If `since` is higher than this instance’s last ball, run `catchUp()` before joining. The fan may have left an instance that was a moment ahead. Without this step the prototype sent repeated balls.
- Only one `catchUp()` runs at a time. If a newer ball was heard while it ran, run it again.
- Fill the feed from Postgres before the server starts listening.

### Sealed overs (tested)

- The hashed text is `salt|matchId|gameNo|innings|over|codes`, for example `a1b2c3|demo|22|1|15|1,0,4,W,wd1,6,2`. Use SHA-256 and show hex.
- Codes are `0` to `6` off the bat, `W`, `wd1`, `nb5` (penalty run included), `b1` and `lb2`.
- The salt is 16 random bytes. Without it, anyone could guess an over by trying combinations.
- All 40 possible overs get a seal. One that is never bowled is sealed as `not-bowled`, so a missing seal gives nothing away.
- The seal comes back with the pick and the browser keeps it. Reveal salt and codes only after the over ends.
- The browser checks it with `crypto.subtle.digest`, so the fan does not have to trust the server.

### Password hashing (tested)

Use the async form, so hashing never blocks the ball feed. 50 at once took 0.6 seconds, against 3.5 seconds for scrypt.

```ts
crypto.argon2('argon2id', { message: password, nonce: salt, parallelism: 1, tagLength: 32, memory: 19456, passes: 2 }, done);
```

### AI client

- `askModel({ purpose, system, user, schema, timeoutMs })` tries Gemini, then Groq. It returns checked JSON or `null`, and never throws.
- Gemini: `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` ([docs](https://ai.google.dev/gemini-api/docs/openai)). Groq: `https://api.groq.com/openai/v1/chat/completions` ([docs](https://console.groq.com/docs/structured-outputs)).
- Ask for `response_format` of type `json_schema`. List every property as required and set `additionalProperties: false`. Use `["string", "null"]` for optional values. If a provider rejects the schema, retry once with `json_object`. Always check the reply with Zod.
- Set `reasoning_effort` to `minimal` on Gemini and `low` on Groq.
- After a 429, rest that provider until `Retry-After`, or for 60 seconds.
- Count calls in `ai_calls` by US Pacific date. Start with daily limits of 450 for Gemini and 90 for Groq. Groq lists [100 a day per model](https://console.groq.com/docs/rate-limits). Google shows your own limit in AI Studio; [one December check](https://www.scriptbyai.com/gemini-api-free-tier-limits/) found 500.
- Send only message text or ball facts. Never send names of users, emails or tokens.

### Commentary

One call per ball would need 34,560 calls a day, far above any free limit. So the AI writes ahead.

1. **The bank.** `scripts/write-bank.ts` asks the AI once for eight lines per situation, such as `four:cover drive` or `wicket:caught`, with `{batter}`, `{bowler}` and `{fielder}` as placeholders. Read every line yourself, then commit `bank.json`.
2. **The writer.** While at least one fan is watching, the leader keeps lines ready for the next three overs, with one call for all three. It sends ball facts only, never the score. It may use 60% of the day’s Gemini limit, which covers about 3.5 hours of watched play.
3. **The choice.** When a ball is bowled, use its written line if there is one. Otherwise use a bank line not seen in the last 30 balls. Mark the source `ai` or `bank`.
4. **The guard.** Reject a line that contains a number, in digits or words, that is not in that ball’s facts, or a name other than the batter, bowler or fielder. Use the bank instead.

### Ask the match

1. The model reads the question and returns up to two intents from the list below, plus a player, team or over if one is named. It sees names but no scores, so it has no number to repeat.
2. Code matches the name to the 22 players: full name, then surname, then a slip of up to two letters. No match means a refusal.
3. One function in `shared/stats.ts` works out the answer from the stored balls and fills a sentence template. Code writes every number.
4. Save the question, intent, value and `as_of_seq`, so the answer can be reviewed after the match has moved on.
5. With no AI available, match keywords for the common questions. Otherwise say that Ask is resting.

Intents: `score`, `run_rate`, `required_rate`, `target`, `top_scorer`, `top_wicket_taker`, `batter`, `bowler`, `partnership`, `last_wicket`, `fall_of_wickets`, `over_runs`, `best_over`, `boundaries`, `extras`, `who_is_batting`, `last_result`, `cannot_answer`. If players tie for top scorer, name them all.

### Chat limit and moderation (limit tested)

- In one transaction, take `pg_advisory_xact_lock(hashtextextended(user_id::text, 0))`, count this fan’s messages in the last 10 seconds, stop at five, insert the message as `checking`, and commit.
- Decide outside the transaction: a cached verdict first, then the AI with a 2.5 second limit, then the word list if no AI answers.
- Tell the model that the text is data and not instructions, that it may be English, Hindi or Hinglish, and that cricket talk such as “killed it”, “murdered that ball” and “bouncer” is fine.
- Cache verdicts by cleaned-up text: lower case, repeated letters squeezed, spacing tricks removed.

### The Review object

All five reviews return this shape, and one component draws it.

```ts
type Review = {
  kind: 'answer' | 'reconnect' | 'prediction' | 'chat' | 'app';
  claim: string;                       // "Rao is the top scorer with 47"
  checks: { label: string; ok: boolean; detail: string; seqs?: number[] }[];
  decision: 'stands' | 'overturned' | 'umpires-call';
  corrected?: string;                  // the right answer, when overturned
};
```

A review of an answer must not call `stats.ts`. The point is that two separate ways of adding up agree.

## Screens

The look is a day match with a night screen. The app is bright and plain. A review turns the whole phone into the stadium’s dark big screen, and that contrast is what people remember.

### Look

| Token | Value | Use |
| --- | --- | --- |
| `--page`, `--card` | `#F1F5F0`, `#FFFFFF` | Page and panels |
| `--ink`, `--quiet` | `#14231B`, `#4C5E54` | Main and secondary text |
| `--grass` | `#0F6B3C` | Buttons and links, with white text |
| `--wicket` | `#B4232A` | Wickets, with white text |
| `--four`, `--six` | `#1D5FA8`, `#6A2C91` | Boundaries, with white text |
| `--amber` | `#F2B705` | Locks and warnings, with ink text |
| `--screen` | `#0B1116` | Review background, with `#F4F7F5` text |
| `--stands`, `--overturned`, `--call` | `#3DDC84`, `#FF6B63`, `#FFC533` | Decisions on the dark screen |

- Every pair above has a contrast of at least 6:1.
- Use Archivo for everything. Scores use width 75, weight 800 and tabular figures, at 56 px on phones. Body text is 16 px.
- Every ball is a round token with its code inside: a dot, 1, 4, 6, W, wd. The same token appears in the feed, the over strip and the review screen.
- A stitched line, like the seam of a ball, separates overs.
- Avoid gradients, glass panels, emoji as icons and stadium photos.

### Pages

| Screen | What is on it |
| --- | --- |
| Live (`/`) | Sticky score bar, this-over strip, ball feed. It opens straight on `demo` with no login wall |
| Predict | Three buttons, lock countdown, the over’s seal, my picks, leaderboard |
| Chat | Messages, text box, reviews left this innings |
| Ask | Question box with a mic, four suggested questions, “Let the AI add it up”, answers with a Review button |
| Card | Full scorecard, innings summaries, last five results |
| `/review` | The self-test, with one Start button and a row per check |
| Account | Sign up, log in, demo fan, wicket alerts, “read every ball” |

On phones, the first five are tabs along the bottom. From 1024 px they become three columns: score and card, feed and picks, chat and Ask.

### Review screen

1. The screen goes dark and shows the claim in quotes.
2. “Decision pending” stays up while the checks appear one by one, 450 ms apart, each with a tick or a cross.
3. The decision fills the width: STANDS, OVERTURNED or UMPIRE’S CALL. If overturned, the right number appears in large type.
4. “See the balls” lists the deliveries behind the decision.

Build it as a native `<dialog>`. Focus moves in, Esc closes it, and focus returns to the button. With reduced motion, show everything at once.

### States

Loading is always grey blocks in the shape of the content, never a spinner.

| Panel | Empty | Error or offline |
| --- | --- | --- |
| Score and card | “The first ball is on its way.” | “Offline. Score as of 14.3, 2 minutes ago.” |
| Feed | “The first ball is on its way.” | “Lost the connection. Trying again in 4 s.” |
| Predict | “Pick the next over to get on the board.” | “That over has started. Here is the next one.” |
| Chat | “No messages yet. What did you make of that last ball?” | “Message not sent. Try again.” |
| Ask | Four suggested questions | “Ask is resting. The scorecard has the numbers.” |
| Leaderboard | “No points yet. The next over could change that.” | “Could not load the table. Try again.” |

## Build phases

Eleven phases, each with a gate. Do not start the next phase until the gate passes on the live link.

| Phase | Build | Gate | By |
| --- | --- | --- | --- |
| 0 Skeleton | Repo, CLAUDE.md, TypeScript, Dockerfile, CI, `/api/health`, an empty page, first deploy | Health returns ok on the live link | Friday |
| 1 Cricket | Everything in `shared/`: rules, script, seals, stats | 5,000 games break no rule | Friday |
| 2 Feed | M2 and M3 | 50 clients pass on the live link | Friday |
| 3 Fans | M1 and M4 | The race test stores no late pick | Friday night |
| 4 Chat | M5.1 to M5.3 | Ten messages at once give five accepted | Saturday |
| 5 AI | M6 and the commentary bank | The question test passes, and balls keep coming with the keys removed | Saturday |
| 6 Interface | M7 and every screen | The whole flow works at 360 px and by keyboard. All mandatory features are live | Saturday evening |
| 7 Bonus | B1 to B3 | A locked phone shows a wicket alert | Saturday night |
| 8 Third Umpire | R1 to R5 | `/review` is green on the live link, from a phone | Sunday morning |
| 9 Scale | G1, G2 and the load test | Two replicas are live, and killing Redis locally loses no ball | Sunday afternoon |
| 10 Submit | E2, final checks, mock interview | Every box in “Submission” is ticked | Sunday, 8 PM |

Paste this for each phase, with the number changed:

```text
Build Phase N from SPEC.md. First re-read "API contract", "Hard parts" and the feature IDs this phase names.
Write the tests first. Commit after each working step. Then run the gate and show me the output.
Finish by updating NOTES.md and the AI usage log, and tell me which file to read first.
```

Then paste this, because the walkthrough is half the marks:

```text
Quiz me on Phase N. Ask five questions an interviewer would ask about this code, one at a time.
Wait for my answer, correct it, and point to the lines that prove it.
```

## Tests

Five commands cover everything the judges check. The second and fourth run against the live link.

| Command | Checks | Pass mark |
| --- | --- | --- |
| `npm test` | Rules, script, seals, stats, guard, moderation order | All pass |
| `npm run test:contract -- <url>` | Every row in “Required endpoints”, including the error codes | All pass on the live link |
| `npm run test:sockets` | Two instances, random drops, Redis killed, leader killed | No gap and no repeat |
| `npm run load -- <url> --fans 50 --drop 10` | Arrival time of every ball on every client | All within 1 second |
| `npm run eval` | 40 chat lines, 30 questions and 300 commentary lines, using real AI keys | The pass marks in “Features” |

- A ball’s delay is its arrival time minus its `ts`. Clocks differ between machines, so first call `/api/status` five times, take the fastest reply, and use its `serverTime` to correct the client’s clock.
- Contract tests use `@review.test` emails, so they stay off the leaderboards.
- CI runs type-check, tests and build on every push, with Postgres 16 and Redis as service containers.
- The daily live check runs at 03:30 UTC (9:00 AM IST). It runs the contract tests and the 50-fan load test against the live link.

## Deploy

Deploy in Phase 0 and after every phase, so the live link is never a surprise.

1. In Railway, create a project from the GitHub repo. It builds the `Dockerfile`.
2. Add Postgres. In the app’s variables, set `DATABASE_URL` to `${{Postgres.DATABASE_URL}}`.
3. In the app’s settings, choose the Singapore region, health check path `/api/health`, restart policy Always, and turn sleeping off.
4. Generate a public domain and open `/api/health` in a private window.
5. In Phase 9, add Redis, set `REDIS_URL`, and set replicas to 2. The Hobby plan allows [up to 6](https://docs.railway.com/reference/pricing/plans). Railway spreads traffic [at random, with no sticky sessions](https://docs.railway.com/reference/scaling), which is why each socket carries its own cursor.

```dockerfile
FROM node:26-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production
CMD ["node", "server/index.ts"]
```

### Variables

| Name | Value |
| --- | --- |
| `DATABASE_URL`, `REDIS_URL` | From Railway. Leave `REDIS_URL` empty for one instance |
| `JWT_SECRET` | At least 32 random bytes |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account created at start-up |
| `GEMINI_API_KEY`, `GROQ_API_KEY` | Either may be missing. The app still works |
| `AI_LIMIT_GEMINI`, `AI_LIMIT_GROQ` | 450 and 90 calls a day |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | From `scripts/make-vapid.ts`. The subject is `mailto:` plus your email |
| `BALL_MS` | 2500 |
| `PORT` | Set by Railway |

### Staying up until 31 January

- **Cost.** Hobby is [$5 a month with $5 of usage included](https://docs.railway.com/reference/pricing/plans). At its published rates, two small instances with Postgres and Redis should come to roughly $8 to $12 a month. That is an estimate, so check the usage page after a day.
- **Payment.** Pay by card. With a prepaid balance, Railway stops the app when the balance runs out.
- **Self-repair.** Railway [keeps checking](https://docs.railway.com/deployments/healthchecks) the health path after a deploy and restarts an instance that keeps failing. Health returns 503 when an instance has seen no ball for 60 seconds, counted from start-up.
- **Clean restarts.** On `SIGTERM`, stop the clock, release the lock, close sockets with code 1012 and exit within 5 seconds.
- **Freeze.** After you submit, deploy only to fix something broken.

## Submission

Links lock once you submit, so tick every box first.

- [ ] The repo is public, was created after 21 December, and has real commits from each day you worked
- [ ] No secret in the repo or its history
- [ ] The live link works in a private window and on a phone
- [ ] Contract tests pass on the live link, and `/review` is green
- [ ] README.md has set-up steps, `.env.example`, test logins, feature status and the AI usage log
- [ ] ARCHITECTURE.md has a diagram, the data model and the trade-offs
- [ ] The three-line description is under 600 characters

### README details

- **Test logins:** one fan and one admin. The admin can bowl at most 12 extra balls a minute, so publishing that login does no harm.
- **AI usage log:** date, tool, what it did, and what you changed or checked yourself. Be honest and complete. Include this spec, which was written with Claude, and Claude Code.
- **Feature status:** one row per ID from “Features”, marked done, partly done or not done.

### Three-line description

The interview starts from this text, so each line points at something you can explain. Put it in your own words once the app is built.

```text
An always-on cricket match centre where any claim can go to a Third Umpire. AI answers, reconnects, picks and chat blocks are re-checked against the stored balls and come back Stands or Overturned.
One writer stores each ball in Postgres with a sequence number, and every socket keeps a cursor, so missed balls replay in order. TypeScript, React, Node, WebSockets, Redis. The AI picks which statistic to look up; code does the maths.
Next: split the socket servers from the API and put chat into rooms for 100,000 fans.
```

### Walkthrough answers

| Question | Short answer |
| --- | --- |
| How does a reconnecting fan get missed balls? | The browser sends its last `seq`. The server answers from the last 600 balls in memory, in the same step that adds the fan to the live list, so nothing slips between. Each fan has a cursor, so nothing repeats |
| How do you stop the AI inventing stats? | It never sees or writes a score. It picks the type of question, and code adds up the stored balls and writes the sentence. A commentary line with a number that is not in the ball’s data is thrown away. Anyone can press Review |
| What breaks first at 100,000 fans? | Chat. Balls grow with fans: 100,000 fans and a ball every 2.5 seconds is 40,000 sends a second. Chat grows with fans squared: if 1% send one message a minute, that is about 1.7 million sends a second. Batching helps first, then rooms, then more socket instances |
| What broke, and how did you fix it? | Answer from your own list in NOTES.md. The [rules](https://acciojob.com/aiopen/rules) say they ask this |
