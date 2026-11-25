CREATE TABLE app.rooms (
  room_code text PRIMARY KEY,
  title text NOT NULL,
  mode text NOT NULL,
  courts integer NOT NULL,
  score_rule jsonb NOT NULL,
  preset text NOT NULL,
  status text NOT NULL,
  schedule_seed bigint NOT NULL,
  version integer NOT NULL DEFAULT 1,
  players jsonb NOT NULL,
  fairness jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.room_secrets (
  room_code text PRIMARY KEY,
  owner_token_hash text NOT NULL,
  levels jsonb NOT NULL
);

CREATE TABLE app.matches (
  id text PRIMARY KEY,
  room_code text NOT NULL,
  round integer NOT NULL,
  court integer NOT NULL,
  team_a jsonb NOT NULL,
  team_b jsonb NOT NULL,
  suggested_handicap integer NOT NULL DEFAULT 0,
  status text NOT NULL,
  referee_client_id text NULL,
  referee_name text NULL,
  score_a integer NOT NULL DEFAULT 0,
  score_b integer NOT NULL DEFAULT 0,
  winner text NULL,
  version integer NOT NULL DEFAULT 1,
  last_mutation_id text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX matches_room_code_idx ON app.matches (room_code);
