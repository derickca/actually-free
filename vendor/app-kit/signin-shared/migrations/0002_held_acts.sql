-- app-kit signin-shared: acts held while a person proves themselves again
-- (spec 01, "Fresh sign-in: send and resume"). Times are Unix seconds.
-- Never KV: the claim must run at most once.
CREATE TABLE IF NOT EXISTS held_acts (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL,
  act         TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  claimed_at  INTEGER
);
CREATE INDEX IF NOT EXISTS held_acts_expires ON held_acts (expires_at);
