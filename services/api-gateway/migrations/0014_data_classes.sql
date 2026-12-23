-- Says which class of data every table holds (section 12.1 of the SRS): C1 internal, C2 confidential,
-- C3 restricted, C4 secret. A comment starts with the class. A column without a comment has the class
-- of its table. A secret is stored encrypted or as a hash, and its comment says which.
-- Comments only, so neither reads nor writes wait. Whoever adds a table gives it a class in the same
-- migration; a test compares this list with the database. Forward fix: later migration.
COMMENT ON TABLE control.migrations IS 'C1. Applied migrations and their digests.';
-- What an organization is and how it is set up. People appear as IDs only.
COMMENT ON TABLE control.tenants IS 'C2. Slug, name and state of a tenant.';
COMMENT ON TABLE control.organizations IS 'C2. Slug, name and state of an organization.';
COMMENT ON TABLE control.organization_identity_providers IS 'C2. Planned sign-in through a company''s own provider. Nothing writes here yet.';
COMMENT ON TABLE control.role_grants IS 'C2. Who has or had which role where.';
COMMENT ON TABLE control.teams IS 'C2. Name and description of a team.';
COMMENT ON TABLE control.team_members IS 'C2. Who belongs to a team.';
COMMENT ON TABLE control.projects IS 'C2. Name, description and state of a project.';
COMMENT ON TABLE control.project_environments IS 'C2. The environments of a project.';
COMMENT ON TABLE control.service_identities IS 'C2. The programs of an organization and what they may do.';
COMMENT ON COLUMN control.service_identities.registration IS 'C4, encrypted. Allows changes to the program''s client at the identity provider.';
COMMENT ON TABLE control.setting_revisions IS 'C2. Every value a setting had, with author and reason.';
COMMENT ON TABLE control.tenant_entitlements IS 'C2. Plan, features and limits of a tenant.';
COMMENT ON TABLE control.event_sequences IS 'C2. The last number given to an event about one thing.';
COMMENT ON TABLE control.outbox_events IS 'C2. Events to publish. They carry IDs, states and digests, never free text.';
COMMENT ON TABLE control.inbox_processed IS 'C2. Events that a consumer has handled.';
-- People.
COMMENT ON TABLE control.users IS 'C3. Names, addresses and preferences of people.';
COMMENT ON TABLE control.auth_sessions IS 'C3. When somebody signed in and with which kind of device.';
COMMENT ON COLUMN control.auth_sessions.sid_hash IS 'C4, hash. The ID of the session at the identity provider.';
COMMENT ON TABLE control.web_sessions IS 'C3. Sessions of browsers, with their times and second factor.';
COMMENT ON COLUMN control.web_sessions.token_hash IS 'C4, hash. The value in the browser''s cookie.';
COMMENT ON COLUMN control.web_sessions.tokens IS 'C4, encrypted. The tokens of the identity provider.';
COMMENT ON TABLE control.account_events IS 'C3. The audit trail of a person''s own account.';
COMMENT ON TABLE control.invitations IS 'C3. The address of an invited person, the role and the answer.';
COMMENT ON COLUMN control.invitations.token_hash IS 'C4, hash. The value in the invitation''s link.';
COMMENT ON TABLE control.mail_messages IS 'C3. Email that waits or has been sent, without its content.';
COMMENT ON COLUMN control.mail_messages.payload IS 'C4, encrypted. Address, content and links. Erased once the message is finished.';
COMMENT ON TABLE control.idempotency_keys IS 'C3. Answers kept for a repeated request, without values that are shown only once.';
-- Accountability, cases and evidence.
COMMENT ON TABLE control.audit_events IS 'C3. The audit trail of a tenant.';
COMMENT ON TABLE control.cases IS 'C3. Title, description and state of a case.';
COMMENT ON TABLE control.case_scopes IS 'C3. Which evidence a case covers and why, in every version.';
COMMENT ON TABLE control.evidence_access_records IS 'C3. Every attempt to read evidence: who, for what and under which decision.';
COMMENT ON TABLE control.evidence_access_outcomes IS 'C3. What came of an attempt.';
COMMENT ON TABLE control.evidence_access_open IS 'C3. Attempts whose outcome is not known yet.';
COMMENT ON TABLE control.evidence_verifications IS 'C3. Results of checking evidence.';
COMMENT ON TABLE control.evidence_export_requests IS 'C3. Requests to take evidence out of a case, with reason and decision.';
