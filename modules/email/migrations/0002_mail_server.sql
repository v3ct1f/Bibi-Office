-- Company email v2: addresses live on a real mail server (Stalwart). We remember the server's ids and the DKIM records.
ALTER TABLE email_domains ADD COLUMN host_id text, ADD COLUMN dkim jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE email_mailboxes ADD COLUMN host_id text;
