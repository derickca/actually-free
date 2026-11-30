-- app-kit ops/: an act running now, claimed by one call so a second
-- isolate does not run it beside the first (app-kit #96). The row goes
-- when the act ends; a claim older than fifteen minutes was left by an
-- isolate that died, and the next fire takes it over.
CREATE TABLE IF NOT EXISTS ops_act_claims (
  act_id TEXT PRIMARY KEY,
  act TEXT NOT NULL,
  claimed_at TEXT NOT NULL
);
