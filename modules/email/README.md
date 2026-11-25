# Company email (`@office/module-email`)

A business uses its **own domain** for email. The owner connects the domain (`yourshop.com`), adds a few DNS records at the place the domain was bought, and Office checks them. Then the owner (or an admin) creates addresses on it, one per employee or shared (`info@`).

## Model

```
domain (one per business; one business per domain across the whole app)
  └─< mailbox (local part, optional employee, display name)
```

- **Domain**: `PUT /domain { domain }`. Public mail services (gmail.com...) and Office's own domain are refused. Changing it needs no addresses; a domain already used by another business is refused. Removing it needs no addresses.
- **DNS records** (`GET /overview`, owners/admins only): `_office-verify` TXT (proves ownership; **required before addresses can be created**), MX to the mail server, SPF, DMARC. `POST /domain/check` looks them up and stores what it found. Losing the verify record sets the domain back to "not checked yet".
- **Addresses**: `POST /mailboxes { localPart, userId?, displayName? }`. Names like `postmaster`, `abuse`, `noreply` are kept for the mail system. A person can have several; `userId` null = shared.
- Everyone in the business can see the list (`email:mailbox.read`); only owners/admins manage (`email:mailbox.manage`).

## Mail server settings (environment)

| Variable | Meaning | Default |
|---|---|---|
| `OFFICE_MAIL_HOST` | Server the MX record points to | `mail.bibidesk.com` |
| `OFFICE_MAIL_IMAP_HOST` / `OFFICE_MAIL_SMTP_HOST` | Shown to employees for their mail app | same as above |
| `OFFICE_MAIL_LIVE` | `true` once a real mail server is connected. Until then addresses show as **Reserved** | off |

## Not yet
- The mail server itself (receiving, sending, passwords, webmail). v1 only reserves addresses; nothing is delivered.
- DKIM signing records, per-person passwords, forwarding and aliases, storage limits, link to Support's mailbox settings.
