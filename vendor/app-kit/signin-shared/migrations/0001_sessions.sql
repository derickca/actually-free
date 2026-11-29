-- app-kit signin-shared: this migration once made the kit's session table
-- under the name sessions. app-kit #32 moved it to app_kit_sessions
-- (0006_app_kit_sessions.sql), because an app's own sessions table took
-- the name first: CREATE TABLE IF NOT EXISTS silently did nothing there,
-- and its CREATE INDEX on sid failed outright. It now touches nothing; a
-- database that ran it before keeps its old table, unused by the kit.
SELECT 1;
