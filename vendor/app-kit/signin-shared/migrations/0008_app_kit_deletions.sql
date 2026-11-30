-- app-kit #28: each centre deletion the kit has applied, once per person,
-- whether account.deleted brought it or the daily deleted-accounts read
-- (catchUpDeletions). A second word of the same deletion does nothing, and
-- the read starts after the latest deleted_at here. deleted_at is the
-- centre's ISO time (null when an event brought it); applied_at is Unix
-- seconds. sub is the centre's opaque id: the record holds nothing else.
CREATE TABLE IF NOT EXISTS app_kit_deletions (
  sub         TEXT PRIMARY KEY,
  deleted_at  TEXT,
  applied_at  INTEGER NOT NULL
);
