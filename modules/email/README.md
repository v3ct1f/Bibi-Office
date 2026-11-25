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

## The mail server (Stalwart)

Addresses live on one shared mail server, [Stalwart](https://stalw.art), run next to Office (`infra/prod`, setup steps in `docs/mail-server.md`). Office reaches it over its JMAP admin API (`src/host.ts`, `stalwartHost`) and only ever sends it: domain names, address names, display names and passwords. **Passwords are passed straight to the mail server and never stored or logged by Office.**

- When a domain is first verified, it is added to the mail server, which creates the DKIM key; Office stores the DKIM record to show (`email_domains.dkim`, `host_id`).
- Creating an address creates the account on the server **first**; if the server refuses or is down, nothing is saved. An optional first password can be given; `POST /mailboxes/:id/password` sets a new one. Removing an address or the domain removes it on the server too.
- Without a mail server connected, addresses are only **reserved** ("Reserved") and passwords can't be set. Addresses created while reserved are **not** pushed to the server later (remove and re-add them).
- Tests: `tests/host.test.ts` (client against a pretend server, no database) and `apps/api/test/email.test.ts` (with a fake server).

| Variable | Meaning | Default |
|---|---|---|
| `STALWART_URL` / `STALWART_API_KEY` | Where the API reaches the mail server, and its API key. Both set = mail server connected | none (reserved only) |
| `OFFICE_MAIL_HOST` | Server the customers' MX records point to | `mail.bibidesk.com` |
| `OFFICE_MAIL_IMAP_HOST` / `OFFICE_MAIL_SMTP_HOST` | Shown to employees for their mail app | same as above |

## Not yet
- Webmail, forwarding and aliases, storage limits per plan, employees resetting their own password, a mail-queue view.
- Backups of the mail volumes; moving reserved addresses onto the server once it is connected.
- Everything here is untested against a real Stalwart (no Docker on the development PC).
