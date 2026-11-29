-- app-kit signin-memberspark: a local account linked to its MemberSpark
-- ID (spec 01, "Moving to MemberSpark later"), so the app's data keyed
-- to local_id stays the person's. One link per local account and per
-- centre account. linked_at is Unix seconds.
CREATE TABLE IF NOT EXISTS account_links (
  local_id   TEXT PRIMARY KEY,
  sub        TEXT NOT NULL UNIQUE,
  linked_at  INTEGER NOT NULL
);
