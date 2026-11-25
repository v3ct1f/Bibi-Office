import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defineModule, route } from "@office/sdk";
import { checkDomain, createMailbox, deleteMailbox, DomainInput, MailboxInput, overview, P, PasswordInput, people, removeDomain, setDomain, setMailboxPassword } from "./service.ts";

export { setResolver } from "./service.ts";
export { setHost, stalwartHost, dkimFromZone, type MailHost } from "./host.ts";

const Id = z.object({ id: z.uuid() });
const EVENTS = ["email.domain.verified", "email.mailbox.created", "email.mailbox.deleted"];

export default defineModule({
  manifest: {
    key: "email",
    name: "Company email",
    version: "1.0.0",
    office: "^1.0",
    description: "Use your own web address for email. Connect your domain, then create addresses on it for you and your team (anna@yourshop.com).",
    icon: "mail",
    category: "operations",
    permissions: {
      declares: [
        { key: P.READ, label: "See the company's email addresses" },
        { key: P.MANAGE, label: "Connect the domain and create or remove email addresses" },
      ],
      requires: ["core:members.read"],
    },
    roles: { manager: [P.READ], member: [P.READ], viewer: [P.READ] },
    entities: ["mailbox"],
    events: { emits: EVENTS.map((type) => ({ type })), subscribes: [] },
    workflow: { triggers: EVENTS, actions: [] },
    ui: { slots: [{ slot: "nav.main", label: "Company email", icon: "mail", route: "/email", permission: P.READ }] },
    api: { basePath: "/email" },
  },
  migrationsDir: fileURLToPath(new URL("../migrations", import.meta.url)),
  routes: [
    route({ method: "GET", path: "/overview", permission: P.READ, handler: (ctx) => overview(ctx) }),
    route({ method: "GET", path: "/people", permission: P.MANAGE, handler: (ctx) => people(ctx) }),
    route({ method: "PUT", path: "/domain", permission: P.MANAGE, body: DomainInput, handler: (ctx, { body }) => setDomain(ctx, body) }),
    route({ method: "POST", path: "/domain/check", permission: P.MANAGE, handler: (ctx) => checkDomain(ctx) }),
    route({ method: "DELETE", path: "/domain", permission: P.MANAGE, status: 204, handler: (ctx) => removeDomain(ctx) }),
    route({ method: "POST", path: "/mailboxes", permission: P.MANAGE, status: 201, body: MailboxInput, handler: (ctx, { body }) => createMailbox(ctx, body) }),
    route({ method: "POST", path: "/mailboxes/:id/password", permission: P.MANAGE, params: Id, status: 204, body: PasswordInput, handler: (ctx, { params, body }) => setMailboxPassword(ctx, params.id, body.password) }),
    route({ method: "DELETE", path: "/mailboxes/:id", permission: P.MANAGE, params: Id, status: 204, handler: (ctx, { params }) => deleteMailbox(ctx, params.id) }),
  ],
});
