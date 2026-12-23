-- Cases, what each one may look at, and every request for evidence. The evidence itself is never
-- here: it stays in the evidence store. New tables, and two indexes on the audit trail that are
-- built under a short write lock. Forward fix: later migration.
CREATE TABLE control.cases (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 organization_id uuid NOT NULL,
 title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
 description text NOT NULL DEFAULT '' CHECK (length(description)<=4000),
 -- The state and number of the newest scope revision, repeated here for lists.
 status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
 scope_revision integer NOT NULL DEFAULT 1 CHECK (scope_revision>0),
 -- The newest scope revision that the evidence store has confirmed. The application cannot write
 -- it: evidence stays unavailable until a store exists that confirms a scope.
 registered_revision integer CHECK (registered_revision BETWEEN 1 AND scope_revision),
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_by uuid NOT NULL REFERENCES control.users,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 closed_at timestamptz,
 CHECK ((status='closed')=(closed_at IS NOT NULL)),
 UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,organization_id) REFERENCES control.organizations (tenant_id,id)
);
CREATE INDEX cases_by_organization ON control.cases (organization_id,id);
-- Append-only. Which records a case may look at and why, one row per change. Closing and reopening
-- a case are changes too, so the evidence store learns of them in the same order.
CREATE TABLE control.case_scopes (
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 revision integer NOT NULL CHECK (revision>0),
 status text NOT NULL CHECK (status IN ('open','closed')),
 purpose text NOT NULL CHECK (purpose ~ '^[a-z][a-z0-9_]{0,63}$'),
 source_ids text[] NOT NULL CHECK (cardinality(source_ids) BETWEEN 1 AND 256),
 -- By the time the store received a record. The first bound is included, the second is not.
 ingested_from timestamptz,
 ingested_until timestamptz,
 -- Null: every record of the sources. Otherwise only these, as pairs of first and last ID.
 evidence_ranges jsonb CHECK (jsonb_typeof(evidence_ranges)='array'
  AND jsonb_array_length(evidence_ranges) BETWEEN 1 AND 256),
 reason text CHECK (length(reason)<=512),
 changed_by uuid NOT NULL REFERENCES control.users,
 decision_id text NOT NULL CHECK (length(decision_id)<=40),
 policy_version text NOT NULL CHECK (length(policy_version)<=40),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (case_id,revision),
 CHECK (ingested_until>ingested_from),
 FOREIGN KEY (tenant_id,case_id) REFERENCES control.cases (tenant_id,id)
);
-- Append-only. Who asked for what, and the decision that allowed it. Committed before the store is
-- asked, so a crash cannot hide a request.
CREATE TABLE control.evidence_access_records (
 tenant_id uuid NOT NULL,
 access_id uuid NOT NULL,
 attempt integer NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 1000),
 case_id uuid NOT NULL,
 scope_revision integer NOT NULL,
 operation text NOT NULL CHECK (operation ~ '^[a-z_]+(\.[a-z_]+)+$' AND length(operation)<=60),
 query jsonb NOT NULL CHECK (jsonb_typeof(query)='object'),
 query_hash bytea NOT NULL CHECK (octet_length(query_hash)=32),
 purpose text NOT NULL,
 actor_type text NOT NULL CHECK (actor_type IN ('user','service')),
 actor_id uuid NOT NULL,
 client_id text NOT NULL CHECK (length(client_id)<=255),
 session_ref text CHECK (length(session_ref)<=80),
 mfa_at timestamptz,
 decision_id text NOT NULL UNIQUE CHECK (length(decision_id)<=40),
 policy_version text NOT NULL CHECK (length(policy_version)<=40),
 correlation_id text NOT NULL CHECK (length(correlation_id)<=80),
 requested_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (access_id,attempt),
 UNIQUE (tenant_id,access_id,attempt),
 FOREIGN KEY (tenant_id,case_id) REFERENCES control.cases (tenant_id,id),
 FOREIGN KEY (case_id,scope_revision) REFERENCES control.case_scopes (case_id,revision)
);
CREATE INDEX verifications_by_case ON control.evidence_access_records (case_id,access_id,attempt)
 WHERE operation='evidence.verify';
-- Append-only. How an attempt ended, written before anything is shown. completed: the store released
-- the records and this service was about to send them. No outcome says that a person saw them.
-- unknown: nobody can tell, because the attempt was interrupted.
CREATE TABLE control.evidence_access_outcomes (
 tenant_id uuid NOT NULL,
 access_id uuid NOT NULL,
 attempt integer NOT NULL,
 outcome text NOT NULL CHECK (outcome IN ('completed','refused','failed','unknown')),
 code text CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
 record_count integer NOT NULL DEFAULT 0 CHECK (record_count BETWEEN 0 AND 100),
 evidence_ids text[] NOT NULL DEFAULT '{}' CHECK (cardinality(evidence_ids)<=100),
 -- The store's own custody record of the release.
 custody_id text CHECK (length(custody_id)<=40),
 finished_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (access_id,attempt),
 CHECK ((outcome='completed')=(code IS NULL)),
 CHECK (outcome='completed' OR (record_count=0 AND evidence_ids='{}')),
 FOREIGN KEY (tenant_id,access_id,attempt)
  REFERENCES control.evidence_access_records (tenant_id,access_id,attempt)
);
-- Attempts without an outcome. A row leaves in the transaction that writes the outcome, so one that
-- is still here after a few minutes belongs to a request that was interrupted.
CREATE TABLE control.evidence_access_open (
 tenant_id uuid NOT NULL,
 access_id uuid NOT NULL,
 attempt integer NOT NULL,
 since timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (access_id,attempt),
 FOREIGN KEY (tenant_id,access_id,attempt)
  REFERENCES control.evidence_access_records (tenant_id,access_id,attempt)
);
CREATE INDEX interrupted_accesses ON control.evidence_access_open (since);
-- Append-only. What a finished check found, for the request that asked for it. A check never changes
-- the evidence.
CREATE TABLE control.evidence_verifications (
 tenant_id uuid NOT NULL,
 access_id uuid NOT NULL,
 attempt integer NOT NULL,
 verdict text NOT NULL CHECK (verdict IN ('pass','fail','incomplete')),
 summary jsonb NOT NULL CHECK (jsonb_typeof(summary)='object'),
 report_digest text NOT NULL CHECK (report_digest ~ '^sha256:[0-9a-f]{64}$'),
 PRIMARY KEY (access_id,attempt),
 FOREIGN KEY (tenant_id,access_id,attempt)
  REFERENCES control.evidence_access_records (tenant_id,access_id,attempt)
);
-- A copy of evidence may leave only after somebody else agreed. The last check keeps that true even
-- if the application is wrong.
CREATE TABLE control.evidence_export_requests (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 case_id uuid NOT NULL,
 scope_revision integer NOT NULL,
 -- Null: everything in the scope of the case.
 evidence_ids text[] CHECK (cardinality(evidence_ids) BETWEEN 1 AND 100),
 redaction_profile text NOT NULL CHECK (redaction_profile='standard'),
 reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 512),
 status text NOT NULL DEFAULT 'pending_approval'
  CHECK (status IN ('pending_approval','approved','rejected','cancelled')),
 requested_by uuid NOT NULL REFERENCES control.users,
 requested_at timestamptz NOT NULL DEFAULT now(),
 -- When an open request lapses, and later when an unused approval does.
 expires_at timestamptz NOT NULL,
 decided_by uuid REFERENCES control.users,
 decided_at timestamptz,
 decision_reason text CHECK (length(decision_reason)<=512),
 decision_id text CHECK (length(decision_id)<=40),
 policy_version text CHECK (length(policy_version)<=40),
 -- Names the approval to the evidence store. It can be used once.
 approval_id uuid UNIQUE,
 CHECK ((status='pending_approval')=(decided_at IS NULL)),
 CHECK ((status='pending_approval')=(decided_by IS NULL)),
 CHECK ((status='approved')=(approval_id IS NOT NULL)),
 CHECK (status NOT IN ('approved','rejected') OR decided_by<>requested_by),
 FOREIGN KEY (tenant_id,case_id) REFERENCES control.cases (tenant_id,id),
 FOREIGN KEY (case_id,scope_revision) REFERENCES control.case_scopes (case_id,revision)
);
CREATE INDEX exports_by_case ON control.evidence_export_requests (case_id,id);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['cases','case_scopes','evidence_access_records',
  'evidence_access_outcomes','evidence_access_open','evidence_verifications',
  'evidence_export_requests'] LOOP
   EXECUTE format('ALTER TABLE control.%I ENABLE ROW LEVEL SECURITY',tbl);
   EXECUTE format('ALTER TABLE control.%I FORCE ROW LEVEL SECURITY',tbl);
   EXECUTE format('CREATE POLICY scoped ON control.%I TO af_app USING(tenant_id=control.scope()) WITH CHECK(tenant_id=control.scope())',tbl);
 END LOOP;
END $$;
-- For the job that closes interrupted attempts, which acts for no tenant. It learns which tenant an
-- attempt belongs to and nothing about it; the record itself is only visible inside that tenant.
CREATE POLICY interrupted ON control.evidence_access_open FOR SELECT TO af_app
 USING (control.scope() IS NULL AND since<now()-interval '5 minutes');
GRANT SELECT,INSERT ON control.case_scopes,control.evidence_access_records,
 control.evidence_access_outcomes,control.evidence_verifications TO af_app;
GRANT SELECT,DELETE ON control.evidence_access_open TO af_app;
GRANT INSERT (tenant_id,access_id,attempt) ON control.evidence_access_open TO af_app;
-- A new case starts open and unconfirmed, a new export request undecided.
GRANT SELECT ON control.cases,control.evidence_export_requests TO af_app;
GRANT INSERT (id,tenant_id,organization_id,title,description,created_by) ON control.cases TO af_app;
GRANT UPDATE (title,description,status,scope_revision,revision,updated_at,closed_at)
 ON control.cases TO af_app;
GRANT INSERT (id,tenant_id,case_id,scope_revision,evidence_ids,redaction_profile,reason,requested_by,
 expires_at) ON control.evidence_export_requests TO af_app;
GRANT UPDATE (status,expires_at,decided_by,decided_at,decision_reason,decision_id,policy_version,
 approval_id) ON control.evidence_export_requests TO af_app;
CREATE INDEX audit_by_actor ON control.audit_events (tenant_id,actor_id,seq);
CREATE INDEX audit_by_target ON control.audit_events (tenant_id,target,seq) WHERE target IS NOT NULL;
