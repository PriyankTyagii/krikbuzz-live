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

Redis makes it fast. Postgres makes it correct.

## Three decisions to defend

**One writer.** Only the instance holding a Postgres advisory lock bowls. If it dies, the lock
frees itself and the other instance carries on. If two ever tried, the primary key
`(match_id, seq)` would stop the second.

**The game is scripted before its first ball.** A seed produces the whole game. That lets the AI
write lines ahead without slowing the feed, and lets each over be sealed before picks open. No
endpoint ever returns a seed, an unbowled ball, or the salt of an over that has not ended.

**The AI never sits in the path of a ball.** Every AI feature has a non-AI answer ready.

## Data model

Thirteen tables. The `balls` table is the one that matters — everything else is derived from it or
points at it. See [server/migrations/001_init.sql](server/migrations/001_init.sql) for the exact
DDL, and the "Data model" section of [SPEC.md](SPEC.md) for why each key is shaped the way it is.

_(Filled in as the phases land.)_

## Trade-offs

| Choice | Instead of | Why |
| --- | --- | --- |
| Plain `ws` | Socket.IO | The contract needs a plain WebSocket. Socket.IO speaks its own protocol, so a judge's client could not connect. |
| Plain SQL through `pg` | An ORM | Locks, unique keys and transactions do the hard work here. An ORM would hide the one thing worth reading. |
| One Node process serving web, API and sockets | Separate services | One port, so there is no CORS to configure and one health check covers everything. Splitting the socket servers from the API is the next step, not this one. |
| A scripted game from a seed | A live data feed | Real-match feeds cost time and score nothing, and a script can be sealed before it is bowled. |
| Node 26's built-in `crypto.argon2` | `bcrypt` or `scrypt` | No native build step, and the async form never blocks the ball feed: 50 hashes at once took 0.6 s against 3.5 s for scrypt. |

_(Expanded as the phases land.)_
