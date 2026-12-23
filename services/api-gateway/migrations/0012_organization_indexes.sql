-- The list of an organization's invitations had no index of its own and walked through everybody's.
CREATE INDEX invitations_by_organization ON control.invitations (organization_id,id);
-- No statement looks for a person by address.
DROP INDEX control.users_by_email;
-- The audit trail, the plan and the usage belong to a tenant, and an organization shows them as its
-- own. Two organizations in one tenant would see each other there. Fails if a tenant has two.
-- Each statement locks one small table for the moment of building an index. Forward fix: later
-- migration.
ALTER TABLE control.organizations ADD CONSTRAINT one_organization_per_tenant UNIQUE (tenant_id);
