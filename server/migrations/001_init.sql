-- Thirteen tables, and `balls` is the one that matters. Everything else is
-- derived from it or points at it.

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
