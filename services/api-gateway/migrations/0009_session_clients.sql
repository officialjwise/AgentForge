-- One provider session can serve several applications: approving a command-line sign-in in the
-- browser adds that client to the browser's session, and ending the session ends both. The list of
-- sessions has to show it, so every client that presented a token is kept.
-- The provider's own time of the last sign-in is kept as well. Whether someone signed in again after
-- a session was ended is then a comparison within one clock.
-- New columns with constant defaults: no table rewrite. Forward fix: later migration.
ALTER TABLE control.auth_sessions
 ADD COLUMN clients text[] NOT NULL DEFAULT '{}' CHECK (cardinality(clients)<=8),
 ADD COLUMN auth_time timestamptz NOT NULL DEFAULT 'epoch';
GRANT UPDATE (clients,auth_time) ON control.auth_sessions TO af_app;
