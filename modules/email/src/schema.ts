// Mirrors migrations/0001_init.sql (SQL is the source of truth).
import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

const ts = (n: string) => timestamp(n, { withTimezone: true });

export type DomainChecks = Partial<Record<"verify" | "mx" | "spf" | "dkim" | "dmarc", boolean>>;

export const domains = pgTable("email_domains", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  domain: text("domain").notNull(),
  verifyToken: text("verify_token").notNull(),
  status: text("status").$type<"pending" | "verified">().notNull(),
  verifiedAt: ts("verified_at"),
  checks: jsonb("checks").$type<DomainChecks>().notNull(),
  checkedAt: ts("checked_at"),
  hostId: text("host_id"),
  dkim: jsonb("dkim").$type<{ host: string; value: string }[]>().notNull(),
  createdBy: text("created_by"),
  createdAt: ts("created_at").notNull(),
});

export const mailboxes = pgTable("email_mailboxes", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  domainId: uuid("domain_id").notNull(),
  localPart: text("local_part").notNull(),
  displayName: text("display_name"),
  userId: uuid("user_id"),
  hostId: text("host_id"),
  createdBy: text("created_by"),
  createdAt: ts("created_at").notNull(),
});
