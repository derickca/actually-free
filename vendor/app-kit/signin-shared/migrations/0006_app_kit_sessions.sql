-- app-kit #32: the session record (spec 01, "Sessions") in the kit's own
-- table, app_kit_sessions, so it never meets an app's own sessions table
-- (GrabASpot's Better Auth one, where 0001's CREATE TABLE IF NOT EXISTS
-- silently did nothing). 0001's sessions table is no longer used by the
-- kit. Nothing is moved and nothing is dropped: no app ran handle() on it,
-- and a table named sessions may be the app's own.
-- Times are Unix seconds. sub and sid are null for signin-local.
CREATE TABLE IF NOT EXISTS app_kit_sessions (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL,
  sub           TEXT,
  sid           TEXT,
  method        TEXT NOT NULL CHECK (method IN ('popup', 'page', 'silent', 'email_link', 'passkey')),
  shared        INTEGER NOT NULL CHECK (shared IN (0, 1)),
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  fresh_at      INTEGER,
  acting_token  TEXT,
  ops           TEXT
);
CREATE INDEX IF NOT EXISTS app_kit_sessions_sid ON app_kit_sessions (sid);
CREATE INDEX IF NOT EXISTS app_kit_sessions_account ON app_kit_sessions (account_id);
