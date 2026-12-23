-- Service identities, the single sign-on seam, entitlements and settings. New tables only.
-- Forward fix: later migration.
CREATE TABLE control.service_identities (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
 kind text NOT NULL CHECK (kind IN ('runtime_worker','collector','automation','integration','internal')),
 -- pending: the client is not registered at the identity provider yet, so nothing can use it.
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','disabled')),
 idp_client_id text UNIQUE CHECK (length(idp_client_id) BETWEEN 1 AND 255),
 -- Sealed: the provider's address and token for managing this one client.
 registration bytea,
 allowed_actions text[] NOT NULL CHECK (cardinality(allowed_actions) BETWEEN 1 AND 50),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_by uuid NOT NULL REFERENCES control.users,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 secret_issued_at timestamptz,
 CHECK (status='pending' OR (idp_client_id IS NOT NULL AND registration IS NOT NULL)),
 UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id)
);
CREATE UNIQUE INDEX service_name ON control.service_identities (organization_id,lower(name));
CREATE INDEX services_by_organization ON control.service_identities (organization_id,id);
-- A seam for company single sign-on. Only planned rows are possible: no federation exists.
CREATE TABLE control.organization_identity_providers (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 type text NOT NULL CHECK (type IN ('oidc','saml')),
 issuer text NOT NULL CHECK (length(issuer)<=500),
 domain text NOT NULL CHECK (domain ~ '^[a-z0-9.-]{3,190}$'),
 domain_state text NOT NULL DEFAULT 'unverified' CHECK (domain_state IN ('unverified','verified')),
 status text NOT NULL DEFAULT 'planned' CHECK (status='planned'),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id)
);
-- What a tenant may use. plan_code is opaque and no price is stored. The application may add the
-- first row of a new tenant and never change one.
CREATE TABLE control.tenant_entitlements (
 tenant_id uuid PRIMARY KEY REFERENCES control.tenants,
 plan_code text NOT NULL CHECK (plan_code ~ '^[a-z][a-z0-9_]{1,40}$'),
 features jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(features)='array'),
 quotas jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(quotas)='object'),
 seat_limit integer CHECK (seat_limit>=1),
 source text NOT NULL CHECK (source IN ('manual_dev','billing_provider')),
 valid_from timestamptz NOT NULL DEFAULT now(),
 valid_until timestamptz,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 updated_by text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Append-only. The newest revision of a key is its current value; null means "use the default".
CREATE TABLE control.setting_revisions (
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 key text NOT NULL CHECK (key ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$' AND length(key)<=80),
 revision integer NOT NULL CHECK (revision>0),
 value jsonb,
 changed_by uuid NOT NULL REFERENCES control.users,
 reason text CHECK (length(reason)<=500),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (organization_id,key,revision),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id)
);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['service_identities','organization_identity_providers',
  'tenant_entitlements','setting_revisions'] LOOP
   EXECUTE format('ALTER TABLE control.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE control.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY scoped ON control.%I TO af_app USING(tenant_id=control.scope()) WITH CHECK(tenant_id=control.scope())',tbl);
 END LOOP;
END $$;
CREATE POLICY signing_in ON control.service_identities FOR SELECT TO af_app
 USING (idp_client_id=control.login() OR id=control.actor());
CREATE POLICY first_row_only ON control.tenant_entitlements AS RESTRICTIVE FOR INSERT TO af_app
 WITH CHECK (source='manual_dev' AND revision=1);
-- Session lifetimes follow the strictest organization a person belongs to.
CREATE POLICY joined ON control.setting_revisions FOR SELECT TO af_app USING (EXISTS (
 SELECT 1 FROM control.role_grants g
 WHERE g.scope_type='organization' AND g.scope_id=setting_revisions.organization_id
  AND g.principal_id=control.actor() AND g.revoked_at IS NULL));
GRANT SELECT,INSERT ON control.service_identities,control.tenant_entitlements,control.setting_revisions TO af_app;
GRANT SELECT ON control.organization_identity_providers TO af_app;
GRANT UPDATE (name,status,idp_client_id,registration,allowed_actions,revision,updated_at,secret_issued_at)
 ON control.service_identities TO af_app;
