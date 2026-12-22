-- How a service identity proves who it is at the identity provider: with a secret that the provider
-- issued, or with a private key that never left the service.
-- One column with a constant default: no table rewrite. Forward fix: later migration.
ALTER TABLE control.service_identities
 ADD COLUMN credential text NOT NULL DEFAULT 'client_secret'
  CHECK (credential IN ('client_secret','private_key'));
GRANT UPDATE (credential) ON control.service_identities TO af_app;
