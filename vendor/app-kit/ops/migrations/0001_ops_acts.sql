-- app-kit ops/: each act the door confirmed, once per act_id (Spec 2,
-- "Each act lands once"). Only confirmed acts are kept: an outstanding
-- act is safe to fire again, and runs again.
CREATE TABLE IF NOT EXISTS ops_acts (
  act_id TEXT PRIMARY KEY,
  act TEXT NOT NULL,
  detail TEXT,
  confirmed_at TEXT NOT NULL
);
