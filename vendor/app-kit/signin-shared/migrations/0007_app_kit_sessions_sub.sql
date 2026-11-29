-- app-kit #33: a back-channel logout with no sid ends every session of
-- that person, so the store ends sessions by sub (endBySub).
CREATE INDEX IF NOT EXISTS app_kit_sessions_sub ON app_kit_sessions (sub);
