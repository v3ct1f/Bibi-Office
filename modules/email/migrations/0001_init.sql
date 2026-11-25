-- Company email v1: the business's own domain (one per business) and the addresses on it.
-- A domain can belong to only one business in the whole app (unique index, checked across tenants).
-- Passwords and the mail server itself are not part of v1: addresses are reserved here and handed to the mail server later.

CREATE TABLE email_domains (
  id             uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  domain         text NOT NULL CHECK (domain = lower(domain) AND domain ~ '^[a-z0-9.-]+$'),
  verify_token   text NOT NULL,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified')),
  verified_at    timestamptz,
  checks         jsonb NOT NULL DEFAULT '{}'::jsonb,
  checked_at     timestamptz,
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id),
  UNIQUE (tenant_id, id),
  CHECK ((status = 'verified') = (verified_at IS NOT NULL))
);
CREATE UNIQUE INDEX email_domains_domain_key ON email_domains (domain);

CREATE TABLE email_mailboxes (
  id            uuid PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  domain_id     uuid NOT NULL,
  local_part    text NOT NULL CHECK (local_part = lower(local_part) AND local_part ~ '^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$'),
  display_name  text,
  -- The employee this address belongs to; null = a shared address such as info@.
  user_id       uuid,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, local_part),
  FOREIGN KEY (tenant_id, domain_id) REFERENCES email_domains(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX email_mailboxes_user_idx ON email_mailboxes (tenant_id, user_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['email_domains','email_mailboxes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON email_domains, email_mailboxes TO office_app;
