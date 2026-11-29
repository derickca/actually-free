-- app-kit services: the URLs search.notify sent today (spec 02,
-- "services/search"), one row per URL, so a URL goes once a day. `day` is
-- the UTC date, YYYY-MM-DD; rows from an earlier day are cleared on send.
CREATE TABLE IF NOT EXISTS search_sent (
  day      TEXT NOT NULL,
  url      TEXT NOT NULL,
  sent_at  INTEGER NOT NULL,
  PRIMARY KEY (day, url)
);
