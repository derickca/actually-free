-- app-kit signin-memberspark: a new person's arrival, kept while the
-- product's joining screen runs (spec 01, "signin-memberspark": the
-- pending arrival, a 15-minute record). Times are Unix seconds.
-- identity is the centre identity as JSON. Finished at most once.
CREATE TABLE IF NOT EXISTS pending_arrivals (
  id          TEXT PRIMARY KEY,
  identity    TEXT NOT NULL,
  return_to   TEXT NOT NULL,
  method      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  claimed_at  INTEGER
);
CREATE INDEX IF NOT EXISTS pending_arrivals_expires ON pending_arrivals (expires_at);
