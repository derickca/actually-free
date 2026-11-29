-- app-kit #31: a new person's arrival keeps what the centre granted (the
-- access token) beside the identity, as JSON, so the product's started
-- hook has it when the joining screen finishes. Null where none was given.
ALTER TABLE pending_arrivals ADD COLUMN grant_json TEXT;
