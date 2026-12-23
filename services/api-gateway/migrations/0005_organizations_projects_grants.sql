-- Organizations, projects, teams, invitations and every role grant. Tenant-scoped, with composite
-- foreign keys that repeat tenant_id, so a row can never point into another tenant. New tables,
-- plus two read policies on tenants. Forward fix: later migration.
CREATE TABLE control.organizations (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES control.tenants,
 slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','pending_deletion')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (tenant_id,id)
);
-- Every role a person holds, at organization, project or case level. A change revokes the row and
-- adds another, so the history of who could do what stays complete.
CREATE TABLE control.role_grants (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 principal_type text NOT NULL DEFAULT 'user' CHECK (principal_type='user'),
 principal_id uuid NOT NULL REFERENCES control.users,
 role text NOT NULL,
 scope_type text NOT NULL,
 scope_id uuid NOT NULL,
 granted_by uuid,
 valid_from timestamptz NOT NULL DEFAULT now(),
 valid_until timestamptz,
 -- When this person got any role here without a break. A change of role keeps it.
 since timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,
 revoked_by uuid,
 -- Counts every role this person ever had in this scope, so a version read before someone left
 -- and came back is never mistaken for the current one.
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 UNIQUE (scope_type,scope_id,principal_id,revision),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id),
 CHECK (CASE scope_type
  WHEN 'organization' THEN scope_id=organization_id AND role IN
   ('org_owner','org_admin','security_admin','billing_admin','auditor','member')
  WHEN 'project' THEN role IN
   ('project_admin','project_maintainer','project_developer','project_viewer')
  WHEN 'case' THEN role IN ('case_lead','case_investigator','case_viewer')
  ELSE false END)
);
CREATE UNIQUE INDEX one_active_role ON control.role_grants (scope_type,scope_id,principal_id)
 WHERE revoked_at IS NULL;
CREATE INDEX grants_of_principal ON control.role_grants (principal_id,organization_id)
 WHERE revoked_at IS NULL;
CREATE INDEX grants_of_tenant ON control.role_grants (tenant_id,principal_id);
CREATE TABLE control.projects (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
 description text NOT NULL DEFAULT '' CHECK (length(description)<=2000),
 visibility text NOT NULL DEFAULT 'organization' CHECK (visibility IN ('organization','private')),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id,slug),
 UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id)
);
CREATE INDEX projects_by_organization ON control.projects (organization_id,id);
CREATE TABLE control.project_environments (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 project_id uuid NOT NULL,
 name text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
 class text NOT NULL CHECK (class IN ('development','test','staging','production')),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (project_id,name),
 UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,project_id) REFERENCES control.projects (tenant_id,id)
);
CREATE TABLE control.teams (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
 description text NOT NULL DEFAULT '' CHECK (length(description)<=500),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id)
);
CREATE UNIQUE INDEX team_name ON control.teams (organization_id,lower(name));
CREATE TABLE control.team_members (
 tenant_id uuid NOT NULL,
 team_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES control.users,
 added_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (team_id,user_id),
 FOREIGN KEY (tenant_id,team_id) REFERENCES control.teams (tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX teams_of_user ON control.team_members (user_id);
CREATE TABLE control.invitations (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 email text NOT NULL CHECK (length(email) BETWEEN 6 AND 254 AND email=lower(email)),
 role text NOT NULL CHECK (role IN
  ('org_owner','org_admin','security_admin','billing_admin','auditor','member')),
 -- The digest of a random 256-bit value. The value itself exists only in the email.
 token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash)=32),
 -- A pending row past expires_at counts as expired. It is stored as expired once another
 -- invitation for the same address replaces it.
 status text NOT NULL DEFAULT 'pending'
  CHECK (status IN ('pending','accepted','declined','revoked','expired')),
 expires_at timestamptz NOT NULL,
 created_by uuid NOT NULL REFERENCES control.users,
 created_at timestamptz NOT NULL DEFAULT now(),
 sent_at timestamptz NOT NULL DEFAULT now(),
 send_count integer NOT NULL DEFAULT 1 CHECK (send_count>0),
 -- The newest message with this invitation, for its delivery state.
 mail_id uuid,
 decided_at timestamptz,
 decided_by uuid,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 CHECK ((status='pending')=(decided_at IS NULL)),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id)
);
CREATE UNIQUE INDEX one_pending_invitation ON control.invitations (organization_id,email)
 WHERE status='pending';
CREATE INDEX invitations_by_email ON control.invitations (email) WHERE status='pending';
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['organizations','role_grants','projects','project_environments',
  'teams','team_members','invitations'] LOOP
   EXECUTE format('ALTER TABLE control.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE control.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY scoped ON control.%I TO af_app USING(tenant_id=control.scope()) WITH CHECK(tenant_id=control.scope())',tbl);
 END LOOP;
END $$;
-- Before a tenant is known, a person may read only their own grants, the organizations those
-- grants name, and invitations sent to their own verified address.
CREATE POLICY own ON control.role_grants FOR SELECT TO af_app USING (principal_id=control.actor());
CREATE POLICY joined ON control.organizations FOR SELECT TO af_app USING (EXISTS (
 SELECT 1 FROM control.role_grants g
 WHERE g.scope_type='organization' AND g.scope_id=organizations.id
  AND g.principal_id=control.actor() AND g.revoked_at IS NULL));
CREATE POLICY joined ON control.tenants FOR SELECT TO af_app USING (EXISTS (
 SELECT 1 FROM control.role_grants g
 WHERE g.tenant_id=tenants.id AND g.principal_id=control.actor() AND g.revoked_at IS NULL));
CREATE POLICY presented ON control.invitations FOR SELECT TO af_app
 USING (encode(token_hash,'hex')=control.handle());
CREATE POLICY addressed ON control.invitations FOR SELECT TO af_app USING (EXISTS (
 SELECT 1 FROM control.users u
 WHERE u.id=control.actor() AND u.email_verified AND lower(u.email)=invitations.email));
-- A tenant sees the people who are, or were, its members. Former members stay readable so the
-- audit trail can still name them.
CREATE POLICY colleague ON control.users FOR SELECT TO af_app USING (EXISTS (
 SELECT 1 FROM control.role_grants g
 WHERE g.tenant_id=control.scope() AND g.principal_id=users.id));
GRANT SELECT,INSERT ON control.organizations,control.role_grants,control.projects,
 control.project_environments,control.teams,control.invitations TO af_app;
GRANT UPDATE (slug,name,revision,updated_at) ON control.organizations TO af_app;
GRANT UPDATE (revoked_at,revoked_by) ON control.role_grants TO af_app;
GRANT UPDATE (slug,name,description,visibility,status,revision,updated_at) ON control.projects TO af_app;
GRANT UPDATE (name,revision,updated_at) ON control.project_environments TO af_app;
GRANT DELETE ON control.project_environments,control.teams TO af_app;
GRANT UPDATE (name,description,revision,updated_at) ON control.teams TO af_app;
GRANT SELECT,INSERT,DELETE ON control.team_members TO af_app;
GRANT UPDATE (token_hash,status,expires_at,sent_at,send_count,mail_id,decided_at,decided_by,revision)
 ON control.invitations TO af_app;
