-- Establish tenant root and enforce isolation. Exclusive lock on new table only.
-- Forward fix constraints or policies via a subsequent locked migration.
CREATE TABLE control.tenants (
 id uuid PRIMARY KEY,
 slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
 display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','pending_deletion')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE control.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE control.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY scoped ON control.tenants TO af_app USING(id=control.scope()) WITH CHECK(id=control.scope());
GRANT SELECT, INSERT ON control.tenants TO af_app;
