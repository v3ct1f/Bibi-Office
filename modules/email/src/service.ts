import { randomBytes } from "node:crypto";
import { promises as nodeDns } from "node:dns";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { uuidv7 } from "@office/db";
import { moduleErrors as E, type ModuleContext } from "@office/sdk";
import { getHost } from "./host.ts";
import { domains, mailboxes, type DomainChecks } from "./schema.ts";

export const P = { READ: "email:mailbox.read", MANAGE: "email:mailbox.manage" } as const;

// ── The mail server the records point at (set by the person who runs Office) ──
export const mailServer = () => {
  const mx = (process.env.OFFICE_MAIL_HOST ?? "mail.bibidesk.com").trim().toLowerCase();
  return {
    mx,
    imapHost: process.env.OFFICE_MAIL_IMAP_HOST?.trim() || mx, imapPort: 993,
    smtpHost: process.env.OFFICE_MAIL_SMTP_HOST?.trim() || mx, smtpPort: 465,
    /** False until a real mail server is connected: addresses are then only reserved. */
    live: getHost() !== null,
  };
};

// ── DNS (replaceable in tests) ───────────────────────────────────────────────
export interface Resolver { txt(name: string): Promise<string[]>; mx(name: string): Promise<string[]> }
const systemResolver: Resolver = {
  async txt(name) { try { return (await nodeDns.resolveTxt(name)).map((r) => r.join("")); } catch { return []; } },
  async mx(name) { try { return (await nodeDns.resolveMx(name)).map((r) => r.exchange.replace(/\.$/, "").toLowerCase()); } catch { return []; } },
};
let resolver: Resolver = systemResolver;
export const setResolver = (r: Resolver | null) => { resolver = r ?? systemResolver; };

// ── Input ────────────────────────────────────────────────────────────────────
/** Public email services: nobody can connect these as "their" domain. */
const BLOCKED = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "proton.me", "protonmail.com", "gmx.com", "gmx.de", "aol.com", "example.com"]);
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const DOMAIN_RE = new RegExp(`^(?=.{4,253}$)(?:${LABEL}\\.)+[a-z]{2,63}$`);
const RESERVED = new Set(["postmaster", "abuse", "hostmaster", "webmaster", "mailer-daemon", "noreply", "no-reply"]);

export const DomainInput = z.object({
  domain: z.string().trim().toLowerCase().transform((d) => d.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").replace(/\.$/, ""))
    .refine((d) => DOMAIN_RE.test(d), "Enter your domain like mybakery.com (no @ and no http://)"),
}).strict();
export const MailboxInput = z.object({
  localPart: z.string().trim().toLowerCase().regex(/^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/, "Use letters, numbers, dots, dashes or underscores (for example anna or anna.lopez)"),
  displayName: z.string().trim().max(200).nullish(),
  /** The employee this address is for; leave out for a shared address such as info@. */
  userId: z.uuid().nullish(),
  /** A first password for the mailbox (kept only by the mail server, never by Office). */
  password: z.string().min(10, "Use at least 10 characters").max(200).nullish(),
}).strict();
export const PasswordInput = z.object({ password: z.string().min(10, "Use at least 10 characters").max(200) }).strict();

const isOurs = (d: string) => d === "bibidesk.com" || d.endsWith(".bibidesk.com") || d === mailServer().mx || d.endsWith(`.${mailServer().mx}`);
const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

// ── What to type at the domain provider ──────────────────────────────────────
export interface DnsRecord { key: keyof DomainChecks; type: "TXT" | "MX"; host: string; value: string; priority?: number; why: string; required: boolean }
export function recordsFor(domain: string, token: string, dkim: { host: string; value: string }[] = []): DnsRecord[] {
  return [
    { key: "verify", type: "TXT", host: `_office-verify.${domain}`, value: `office-verify=${token}`, required: true, why: "Shows that the domain is yours." },
    { key: "mx", type: "MX", host: domain, value: mailServer().mx, priority: 10, required: false, why: "Sends email for your domain to Office's mail server." },
    { key: "spf", type: "TXT", host: domain, value: "v=spf1 mx ~all", required: false, why: "Lets Office's mail server send as you, so your email isn't treated as spam." },
    ...dkim.slice(0, 1).map((r) => ({ key: "dkim" as const, type: "TXT" as const, host: r.host, value: r.value, required: false, why: "Signs your outgoing email so others can tell it really came from you." })),
    { key: "dmarc", type: "TXT", host: `_dmarc.${domain}`, value: "v=DMARC1; p=quarantine; adkim=s; aspf=s", required: false, why: "Tells other mail systems to distrust forged email from your domain." },
  ];
}

async function runChecks(domain: string, token: string, dkim: { host: string; value: string }[]): Promise<DomainChecks> {
  const [verifyTxt, mx, rootTxt, dmarc, dkimTxt] = await Promise.all([
    resolver.txt(`_office-verify.${domain}`), resolver.mx(domain), resolver.txt(domain), resolver.txt(`_dmarc.${domain}`),
    dkim[0] ? resolver.txt(dkim[0].host) : Promise.resolve([] as string[]),
  ]);
  const host = mailServer().mx;
  return {
    verify: verifyTxt.some((t) => t.trim() === `office-verify=${token}`),
    mx: mx.includes(host),
    spf: rootTxt.some((t) => /^v=spf1\b/i.test(t.trim()) && (/\bmx\b/i.test(t) || t.includes(host))),
    dmarc: dmarc.some((t) => /^v=DMARC1\b/i.test(t.trim())),
    ...(dkim[0] ? { dkim: dkimTxt.some((t) => t.includes("v=DKIM1")) } : {}),
  };
}

// ── Reading ──────────────────────────────────────────────────────────────────
const domainRow = async (ctx: ModuleContext) => (await ctx.db.select().from(domains))[0] ?? null;

export async function overview(ctx: ModuleContext) {
  const d = await domainRow(ctx);
  const canManage = ctx.authz.can(P.MANAGE);
  const server = mailServer();
  const rows = d ? await ctx.db.select().from(mailboxes).orderBy(asc(mailboxes.localPart)) : [];
  const people = new Map((await ctx.people.list()).map((p) => [p.userId, p]));
  return {
    canManage,
    server: canManage || d ? server : null,
    domain: d && {
      id: d.id, name: d.domain, status: d.status, verifiedAt: d.verifiedAt, checkedAt: d.checkedAt, checks: d.checks,
      records: canManage ? recordsFor(d.domain, d.verifyToken, d.dkim) : [],
    },
    mailboxes: rows.map((m) => ({
      id: m.id, address: `${m.localPart}@${d!.domain}`, localPart: m.localPart, displayName: m.displayName, userId: m.userId,
      userName: m.userId ? (people.get(m.userId)?.name || people.get(m.userId)?.email || null) : null,
      status: m.hostId ? "active" : "reserved", createdAt: m.createdAt,
    })),
  };
}

// ── Domain ───────────────────────────────────────────────────────────────────
const uniqueViolation = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === "23505" || x?.cause?.code === "23505";
};

export async function setDomain(ctx: ModuleContext, input: z.infer<typeof DomainInput>) {
  const name = input.domain;
  if (BLOCKED.has(name)) throw E.badRequest("That is a public email service. Enter a domain you own, like mybakery.com.");
  if (isOurs(name)) throw E.badRequest("That domain belongs to Office. Enter a domain you own.");
  const existing = await domainRow(ctx);
  if (existing?.domain === name) return overview(ctx);
  if (existing) {
    const [any] = await ctx.db.select({ id: mailboxes.id }).from(mailboxes).limit(1);
    if (any) throw E.conflict("Remove your email addresses before changing the domain.");
    await ctx.db.delete(domains).where(eq(domains.id, existing.id));
  }
  const id = uuidv7();
  try {
    // A nested transaction (savepoint), so a taken domain doesn't spoil the whole request.
    await ctx.db.transaction(async (tx) => {
      await tx.insert(domains).values({
        id, tenantId: ctx.tenantId, domain: name, verifyToken: randomBytes(16).toString("hex"), status: "pending", checks: {}, dkim: [],
        createdBy: ctx.actor.id, createdAt: new Date(),
      });
    });
  } catch (e) {
    if (uniqueViolation(e)) throw E.conflict("That domain is already connected to another business.");
    throw e;
  }
  await ctx.audit.log("email.domain.added", { type: "email_domain", id }, { domain: name });
  return overview(ctx);
}

/** Makes sure the mail server knows the domain (once). Returns its id there, or null when no mail server is connected. */
async function provisionDomain(ctx: ModuleContext) {
  const d = await domainRow(ctx);
  const host = getHost();
  if (!d || !host) return null;
  if (d.hostId) return d.hostId;
  const made = await host.ensureDomain(d.domain);
  await ctx.db.update(domains).set({ hostId: made.id, dkim: made.dkim }).where(eq(domains.id, d.id));
  return made.id;
}

export async function checkDomain(ctx: ModuleContext) {
  const d = await domainRow(ctx);
  if (!d) throw E.notFound("Domain");
  const checks = await runChecks(d.domain, d.verifyToken, d.dkim);
  const nowVerified = checks.verify === true;
  await ctx.db.update(domains).set({
    checks, checkedAt: new Date(),
    ...(nowVerified && d.status !== "verified" ? { status: "verified" as const, verifiedAt: new Date() } : {}),
    ...(!nowVerified && d.status === "verified" ? { status: "pending" as const, verifiedAt: null } : {}),
  }).where(eq(domains.id, d.id));
  if (nowVerified) await provisionDomain(ctx).catch((e) => ctx.log.warn({ err: String(e) }, "mail server: domain not added yet"));
  if (nowVerified && d.status !== "verified") {
    await ctx.audit.log("email.domain.verified", { type: "email_domain", id: d.id }, { domain: d.domain });
    await ctx.events.emit("email.domain.verified", { domain: d.domain });
  }
  return overview(ctx);
}

export async function removeDomain(ctx: ModuleContext) {
  const d = await domainRow(ctx);
  if (!d) return;
  const [m] = await ctx.db.select({ id: mailboxes.id }).from(mailboxes).limit(1);
  if (m) throw E.conflict("Remove your email addresses first.");
  const host = getHost();
  if (d.hostId && host) await host.deleteDomain(d.hostId);
  await ctx.db.delete(domains).where(eq(domains.id, d.id));
  await ctx.audit.log("email.domain.removed", { type: "email_domain", id: d.id }, { domain: d.domain });
}

// ── Addresses ────────────────────────────────────────────────────────────────
export async function createMailbox(ctx: ModuleContext, input: z.infer<typeof MailboxInput>) {
  const d = await domainRow(ctx);
  if (!d) throw E.badRequest("Connect your domain first.");
  if (d.status !== "verified") throw E.badRequest("Check your domain first: Office has to see the verification record before addresses can be created.");
  if (RESERVED.has(input.localPart)) throw E.badRequest(`"${input.localPart}" is kept for the mail system. Choose another name.`);
  if (input.userId && !(await ctx.people.get(input.userId))) throw E.badRequest("That person isn't an active member of this business.");
  const [dupe] = await ctx.db.select({ id: mailboxes.id }).from(mailboxes).where(eq(mailboxes.localPart, input.localPart));
  if (dupe) throw E.conflict(`${input.localPart}@${d.domain} already exists.`);
  // The mail server first: if it refuses, nothing is saved here.
  const host = getHost();
  const hostDomain = host ? await provisionDomain(ctx) : null;
  const account = host && hostDomain ? await host.createAccount({ localPart: input.localPart, domainId: hostDomain, displayName: clean(input.displayName), password: input.password ?? null }) : null;
  const [row] = await ctx.db.insert(mailboxes).values({
    id: uuidv7(), tenantId: ctx.tenantId, domainId: d.id, localPart: input.localPart, displayName: clean(input.displayName),
    hostId: account?.id ?? null, userId: input.userId ?? null, createdBy: ctx.actor.id, createdAt: new Date(),
  }).returning();
  const address = `${row!.localPart}@${d.domain}`;
  await ctx.audit.log("email.mailbox.created", { type: "email_mailbox", id: row!.id }, { address, userId: row!.userId });
  await ctx.events.emit("email.mailbox.created", { id: row!.id, address, userId: row!.userId });
  return overview(ctx);
}

export async function deleteMailbox(ctx: ModuleContext, id: string) {
  const d = await domainRow(ctx);
  const [found] = await ctx.db.select().from(mailboxes).where(eq(mailboxes.id, id));
  if (!found) throw E.notFound("Address");
  const host = getHost();
  if (found.hostId && host) await host.deleteAccount(found.hostId);
  const [row] = await ctx.db.delete(mailboxes).where(eq(mailboxes.id, id)).returning();
  if (!row) throw E.notFound("Address");
  const address = `${row.localPart}@${d?.domain ?? ""}`;
  await ctx.audit.log("email.mailbox.deleted", { type: "email_mailbox", id }, { address });
  await ctx.events.emit("email.mailbox.deleted", { id, address });
}

export async function setMailboxPassword(ctx: ModuleContext, id: string, password: string) {
  const [m] = await ctx.db.select().from(mailboxes).where(eq(mailboxes.id, id));
  if (!m) throw E.notFound("Address");
  const host = getHost();
  if (!host || !m.hostId) throw E.conflict("This address isn't on the mail server yet, so it has no password to set.");
  await host.setPassword(m.hostId, password);
  await ctx.audit.log("email.mailbox.password_set", { type: "email_mailbox", id });
}

export async function people(ctx: ModuleContext) {
  return (await ctx.people.list()).map((p) => ({ userId: p.userId, name: p.name || p.email, email: p.email }));
}
