# The mail server (Company email)

Office runs one mail server, [Stalwart](https://stalw.art), next to everything else (`infra/prod/docker-compose.yml`, service `stalwart`). It holds the mailboxes of **every business's own domain**. Office tells it which domains and addresses exist; people read and send mail in any mail app (Outlook, Apple Mail, phone) over IMAP and SMTP.

**Status: written, not run.** No Docker exists on the development PC, so none of this has run against a real Stalwart. The connection code is tested against a pretend server only, and Stalwart's admin API (`x:Domain/set`, `x:Account/set`, `/jmap/`) was taken from its documentation for version 1. Expect small adjustments on the first real run. If an address can't be created, the error shown in Office comes from the mail server; `docker compose logs stalwart` has the details.

## Before you start: things that can stop email from working
1. **Port 25.** Some server providers block outgoing port 25 on new accounts (Hetzner does until you ask them, usually after a first paid invoice). Without it, Office can *receive* mail but cannot *send* to other mail servers. Ask your provider to open it, or use a mail relay (a "smarthost", set later in Stalwart).
2. **Reverse DNS (PTR).** At your provider, set the server's IP reverse name to `mail.bibidesk.com`. Many mail servers reject mail without it.
3. **Reputation.** A brand-new server IP is often treated as suspicious. Start by sending a few normal messages, and check the IP at mail-tester.com. Expect the first weeks to be bumpy.
4. **Your own domains stay separate.** Bibi's mail (`hello@bibidesk.com`, Resend) is untouched: customers use their own domains, and Office's system emails (invitations, receipts) keep going through Resend.

## One-time setup (after Office itself is running, see `infra/prod/README.md`)
1. **DNS at Namecheap (new records only):** `A` record `mail` → the server IP. (Do not touch `@`, `send`, `rsend`, `_dmarc`, `resend._domainkey`.)
2. **Server:** run `bootstrap-server.sh` again or `ufw allow 25/tcp 465/tcp 993/tcp` (it already does this on new servers). In `/opt/office/.env` check `MAIL_HOST=mail.bibidesk.com`; `make-env.sh` also filled `STALWART_RECOVERY_ADMIN` (user `admin` and a password).
3. **Start it:** `docker compose --env-file .env up -d` (this also makes Caddy fetch the certificate for `mail.bibidesk.com`; give it a minute).
4. **Open its setup page** through an SSH tunnel (the page is never on the internet):
   `ssh -i ~/.ssh/bibi-office-deploy -L 8080:127.0.0.1:8080 root@SERVER_IP`, then `http://localhost:8080`. Sign in as `admin` with the password from `STALWART_RECOVERY_ADMIN`.
5. **In the setup:** server name `mail.bibidesk.com`; storage and directory: the built-in ones; logging: *Console*. For the **TLS certificate**, choose a certificate from files and use Caddy's copy, mounted read-only in the container:
   `/caddy/caddy/certificates/acme-v02.api.letsencrypt.org-directory/mail.bibidesk.com/mail.bibidesk.com.crt` and the same path ending `.key`. (Caddy renews it; restart `stalwart` every ~2 months or when it complains, until this is automated.)
6. **Create an API key for Office:** in the admin page, add an *API key* account with permission to create and delete domains and accounts (`sysDomain*`, `sysAccount*`). Copy the key into `/opt/office/.env` as `STALWART_API_KEY`. Do not paste it in chat.
7. **Remove the setup password:** empty `STALWART_RECOVERY_ADMIN` in `.env`, then `docker compose --env-file .env up -d` again.
8. **Check:** in Office, add a test domain you own under Company email, add the records, press *Check now*, create an address with a password, then log in with a mail app (IMAP `mail.bibidesk.com` port 993, SMTP port 465, user = the full address). Send yourself a message each way.

While `STALWART_API_KEY` is empty, Office keeps working and addresses are simply **reserved** (shown as "Reserved").

## What each business adds at its domain provider
Office shows these on the Company email page, with copy buttons: an ownership TXT record, MX → `mail.bibidesk.com`, SPF (`v=spf1 mx ~all`), the DKIM key Stalwart creates for the domain (shown once Stalwart knows the domain), and DMARC. Only the ownership record is needed to create addresses; the rest decide whether mail arrives and is trusted.

## Backups
The mail lives in the Docker volumes `stalwart_data` (mail) and `stalwart_etc` (settings). `infra/prod/backup.sh` does **not** back them up yet. Before real customers' mail goes in, add a copy of both volumes to the backup, and keep a copy off the server.

## Not done yet
Webmail, forwarding and aliases, storage limits per plan, spam-filter tuning, automatic certificate reload, per-person password reset by the employee, and a proper monitoring view of the mail queue.
