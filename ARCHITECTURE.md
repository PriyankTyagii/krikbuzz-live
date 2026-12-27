# Architecture

One instance bowls, every instance listens, and Postgres has the final word.

## The shape of it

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

Dashed lines are the safety net: every 400 ms each feed asks Postgres for anything it missed.
Both APIs can call the AI, but no ball ever waits for it.

## How a ball travels

1. The leader's clock wakes every 2.5 seconds and takes the next ball from the game script.
2. One transaction stores the ball with `seq = last_seq + 1`, closes or settles an over when
   needed, and moves the match on.
3. After the commit, the leader adds the ball to its own feed and publishes it on Redis.
4. Every instance adds the ball to its feed — the last 600 balls held in memory — then sends it to
   each fan whose cursor is behind it.
5. Every 400 ms each instance also asks Postgres for `last_seq`. If it is behind, it reads the
   missing balls and sends them in order.

Redis makes it fast. Postgres makes it correct. While Redis is down a publish is skipped, never
waited for, so the ball clock keeps its pace.

A reconnect can land on an instance that is a moment behind the one the fan left. That instance
catches up from Postgres before it reads the fan's `since`, so the fan never gets a ball twice.

## Three decisions to defend

**One writer.** Only the instance holding a Postgres advisory lock bowls. If it dies, the lock
frees itself and the other instance carries on. If two ever tried, the primary key
`(match_id, seq)` would stop the second.

**The game is scripted before its first ball.** A seed produces the whole game. That lets the AI
write lines ahead without slowing the feed, and lets each over be sealed before picks open. No
endpoint ever returns a seed, an unbowled ball, or the salt of an over that has not ended.

**The AI never sits in the path of a ball.** Every AI feature has a non-AI answer ready.

## Data model

Thirteen tables. `balls` is the one that matters — everything else is derived from it or
points at it. The exact DDL is
[server/migrations/001_init.sql](server/migrations/001_init.sql).

| Table | Holds | The key worth noticing |
| --- | --- | --- |
| `users` | Fans, guests and the admin | `email` is unique and always stored lower case, so the same address in a different letter case is the same account |
| `matches` | One row per match, and where it is up to | `last_seq` never goes back, even when a new game starts |
| `games` | One row per game, with its seed | The seed is secret until the game ends |
| `overs` | All 40 overs of every game, sealed | `salt` and `codes` stay hidden until `ended` |
| `balls` | Every delivery ever bowled | `PRIMARY KEY (match_id, seq)` — two leaders can never write the same ball |
| `ai_lines` | Commentary written up to eight overs ahead | Keyed by `ball_index`, so a restart does not pay for the same line twice |
| `predictions` | One pick per fan per over | `PRIMARY KEY (match_id, game_no, innings, over, user_id)` |
| `chat_messages` | Every message, including blocked ones | A partial index on `status = 'posted'` keeps the room read cheap |
| `asks` | Every question and its answer | `as_of_seq` is what makes an answer reviewable later |
| `innings_summaries` | The wrap-up for each innings | |
| `ai_calls` | The daily budget, by US Pacific date | |
| `ai_cache` | Moderation verdicts, by cleaned-up text | |
| `push_subscriptions` | Devices wanting wicket alerts | `last_sent_at` enforces one alert every two minutes |

Three keys carry most of the correctness:

**`PRIMARY KEY (match_id, seq)` on `balls`.** Two instances can never write the same ball.
The advisory lock means it should never come to that, but if the lock were ever wrong,
the second writer would get a constraint violation rather than a duplicate delivery.

**The game number is part of the prediction key.** Without it, a fan who picked over 5 in
one game could never pick over 5 again.

**`runs` is a generated column.** `runs_bat + extras` is computed by Postgres and stored,
so a review that re-adds the total in SQL cannot disagree with the application about what
a delivery was worth.

Balls take about 350 MB by 31 January, so nothing needs deleting.

## Why a pick cannot arrive late

The obvious version — read the open over, check it, then insert — has a window between the
check and the insert. A prototype that did it that way let 140 late picks in out of 24,407.

The version here is one statement:

```sql
INSERT INTO predictions (match_id, game_no, innings, over, user_id, bucket)
SELECT m.id, m.open_game, m.open_innings, m.open_over, $4, $5
FROM matches m
WHERE m.id = $1 AND m.open_innings = $2 AND m.open_over = $3
FOR SHARE OF m
ON CONFLICT DO NOTHING
RETURNING game_no, innings, over, bucket;
```

`FOR SHARE OF m` makes the pick and the over's first ball queue for the same match row, so
one of them always comes first. The ball's transaction takes `FOR UPDATE` on that row and
moves the open over on; a pick that arrives after it simply finds no matching row.

No row back means 409, and the code reads the open over again only to choose which 409 it
was: the same over is `already_predicted`, an earlier one `over_locked`, a later one
`over_not_open`.

## Why chat is exactly five in ten seconds

Counting in the application let up to ten messages through when a fan sent ten at once. The
fix is `pg_advisory_xact_lock(hashtextextended(user_id::text, 0))` inside the transaction
that counts and inserts, so one fan's messages are serialised against each other and
nobody else is slowed down.

Moderation happens **outside** that transaction. The row goes in as `checking`, the lock is
released, and the verdict is decided afterwards — otherwise a 2.5 second AI call would hold
the lock open for every message that fan sent.

Because verdicts can arrive out of order, the live push reads `posted_at`, not the message id.
Going by id would skip a message whose check took longer than the one sent after it.

## Who a fan is

A first pick quietly makes a guest. Chat needs a real account, checked by `requireAccount` on the server. Creating an account, by email or Google, updates
that same row, so the fan's points stay theirs.

Sign-in is its own page, `/login?next=…`, so every route in ends back where the fan was.
`web/login/next.ts` only accepts paths on this site, which stops a link using it to send a fan
elsewhere. The service worker ignores every request to another site; when it did not, it answered
for Google's script with our own page and sign-in failed.

The landing page draws its ground with three.js (`web/landing/scene.ts`), built from shapes in code
with no model files. It is a separate download of about 149 KB compressed that only `/` asks for, so
the match centre does not pay for it. Each player is one skinned mesh, posed in code
(`players.ts`), and the graphics driver prepares every material before the scene is shown: doing it
on the first frame froze a laptop for 8.7 seconds. It lowers its resolution if frames run slow, stops when the
tab is hidden, holds still for reduced motion, and is skipped if WebGL is missing. The batting game
is for fun and runs in the browser only: it never touches picks, points or the leaderboard.

Google sign-in goes through Firebase in the browser, which returns an ID token. The server checks
its signature against Google's public keys, with our project as the audience, then issues the same
token as every other login. The identity is the Firebase user id. If the email already belongs to
a password account the login is refused, because sign-up does not verify emails and joining the
two could hand a fan's account to whoever registered the address first.

## Trade-offs

| Choice | Instead of | Why |
| --- | --- | --- |
| Plain `ws` | Socket.IO | The contract needs a plain WebSocket. Socket.IO speaks its own protocol, so a judge's client could not connect. |
| Plain SQL through `pg` | An ORM | Locks, unique keys and transactions do the hard work here. An ORM would hide the one thing worth reading. |
| One Node process serving web, API and sockets | Separate services | One port, so there is no CORS to configure and one health check covers everything. Splitting the socket servers from the API is the next step, not this one. |
| A scripted game from a seed | A live data feed | Real-match feeds cost time and score nothing, and a script can be sealed before it is bowled and written ahead by the AI. |
| Node's built-in `crypto.argon2` | `bcrypt` or `scrypt` | No native build step, and the async form never blocks the ball feed: 50 hashes at once took 0.6 s against 3.5 s for scrypt. |
| Redis for speed, Postgres for truth | Redis as the source of truth | Killing Redis loses no ball, because every feed also asks Postgres for anything it missed every 400 ms. |
| A cursor on every socket | Sticky sessions | The host may spread traffic at random with no sticky sessions, so a reconnect can land on either instance. The fan says where it got to. |
| Rate limits in memory | Rate limits in Postgres | No database round trip on the hot path. The limits that must be *exact* — five chat messages, one pick per over — are enforced in Postgres instead. |
| The AI picks the intent; code does the maths | The AI answers directly | The model never sees a score, so it has no number to repeat and none to invent. |
| A hand-read commentary bank | AI commentary per ball | One call per ball would need 34,560 a day, far above any free limit. The AI writes eight overs in one call instead, only while someone watches, and the bank covers the rest. |

## What breaks first at 100,000 fans

Measured on one laptop, server and clients together: 1,000 fans on one instance, 200 of them
dropped and reconnected, slowest ball 36 ms, no gaps and no repeats. Each ball is turned into JSON
once and kept, so a crowd reconnecting together costs sends and nothing else. More instances share
the match over Redis. Without Redis they still stay correct by reading new balls from Postgres on a
timer, which is slower and is what the two-instance test has run against so far.

Chat. Balls grow with fans: 100,000 fans and a ball every 2.5 seconds is 40,000 sends a
second. Chat grows with fans squared — if 1% send one message a minute, that is about 1.7
million sends a second. Batching helps first (chat is already pushed every 300 ms rather
than per message), then rooms, then more socket instances behind the API.
