import { afterAll, beforeAll, describe, expect, it } from "vitest";
import email, { setHost, setResolver, type MailHost } from "@office/module-email";
import { setup } from "./harness.ts";

let h: Awaited<ReturnType<typeof setup>>;
let alice: string, bob: string, carol: string, tA: string, tB: string;
const A = () => h.client(alice, tA);
const M = "/m/email";
let txt: Record<string, string[]> = {};
let mx: Record<string, string[]> = {};

beforeAll(async () => {
  h = await setup([email]);
  setResolver({ txt: async (n) => txt[n] ?? [], mx: async (n) => mx[n] ?? [] });
  [alice, bob, carol] = await Promise.all([h.token("alice"), h.token("bob"), h.token("carol")]);
  tA = (await h.client(alice).post("/tenants", { slug: "acme", name: "Acme" })).body.id;
  tB = (await h.client(bob).post("/tenants", { slug: "globex", name: "Globex" })).body.id;
  await h.client(carol).get("/me");
  await h.join(tA, alice, carol, ["viewer"]);
});
afterAll(async () => { setResolver(null); await h.teardown(); });

describe("company email", () => {
  let token = "";
  it("is off until enabled, then has no domain", async () => {
    expect((await A().get(`${M}/overview`)).status).toBe(403);
    expect((await A().post("/modules/email/enable", {})).status).toBe(200);
    expect((await A().get(`${M}/overview`)).body).toMatchObject({ domain: null, mailboxes: [] });
  });

  it("refuses public mail services and Office's own domain, and tidies what people type", async () => {
    expect((await A().put(`${M}/domain`, { domain: "gmail.com" })).status).toBe(400);
    expect((await A().put(`${M}/domain`, { domain: "bibidesk.com" })).status).toBe(400);
    expect((await A().put(`${M}/domain`, { domain: "not a domain" })).status).toBe(400);
    const r = await A().put(`${M}/domain`, { domain: "https://www.AcmeShop.com/" });
    expect(r.status).toBe(200);
    expect(r.body.domain).toMatchObject({ name: "acmeshop.com", status: "pending" });
    token = r.body.domain.records.find((x: { key: string }) => x.key === "verify").value;
    expect(token).toMatch(/^office-verify=/);
  });

  it("cannot create addresses until the domain is verified", async () => {
    expect((await A().post(`${M}/mailboxes`, { localPart: "anna" })).status).toBe(400);
    const r = await A().post(`${M}/domain/check`, {});
    expect(r.body.domain).toMatchObject({ status: "pending", checks: { verify: false } });
  });

  it("verifies once the records exist, and reports the optional ones", async () => {
    txt["_office-verify.acmeshop.com"] = [token];
    mx["acmeshop.com"] = ["mail.bibidesk.com"];
    const r = await A().post(`${M}/domain/check`, {});
    expect(r.body.domain).toMatchObject({ status: "verified", checks: { verify: true, mx: true, spf: false, dmarc: false } });
  });

  it("another business cannot take the same domain", async () => {
    await h.client(bob, tB).post("/modules/email/enable", {});
    const r = await h.client(bob, tB).put(`${M}/domain`, { domain: "acmeshop.com" });
    expect(r.status).toBe(409);
  });

  it("creates addresses for people and shared ones; rejects duplicates and reserved names", async () => {
    const carolId = (await A().get(`${M}/people`)).body.find((p: { name: string }) => p.name === "carol").userId;
    const r = await A().post(`${M}/mailboxes`, { localPart: "Carol.M", userId: carolId });
    expect(r.status).toBe(201);
    expect(r.body.mailboxes[0]).toMatchObject({ address: "carol.m@acmeshop.com", userName: "carol", status: "reserved" });
    expect((await A().post(`${M}/mailboxes`, { localPart: "info" })).status).toBe(201);
    expect((await A().post(`${M}/mailboxes`, { localPart: "info" })).status).toBe(409);
    expect((await A().post(`${M}/mailboxes`, { localPart: "postmaster" })).status).toBe(400);
    expect((await A().post(`${M}/mailboxes`, { localPart: "x", userId: "00000000-0000-4000-8000-000000000000" })).status).toBe(400);
  });

  it("members can see the list but not manage; the domain can't change while addresses exist", async () => {
    const C = h.client(carol, tA);
    const o = await C.get(`${M}/overview`);
    expect(o.status).toBe(200);
    expect(o.body).toMatchObject({ canManage: false });
    expect(o.body.domain.records).toEqual([]);
    expect(o.body.mailboxes).toHaveLength(2);
    expect((await C.post(`${M}/mailboxes`, { localPart: "hack" })).status).toBe(403);
    expect((await A().put(`${M}/domain`, { domain: "other.com" })).status).toBe(409);
    expect((await A().del(`${M}/domain`)).status).toBe(409);
  });

  it("removes addresses, then the domain, which frees it for others", async () => {
    const list = (await A().get(`${M}/overview`)).body.mailboxes;
    for (const m of list) expect((await A().del(`${M}/mailboxes/${m.id}`)).status).toBe(204);
    expect((await A().del(`${M}/domain`)).status).toBe(204);
    expect((await h.client(bob, tB).put(`${M}/domain`, { domain: "acmeshop.com" })).status).toBe(200);
  });
});

describe("company email with a mail server connected", () => {
  const log: string[] = [];
  const fakeHost: MailHost = {
    ensureDomain: async (name) => { log.push(`domain ${name}`); return { id: "hd1", dkim: [{ host: "sel._domainkey.acmeshop.com", value: "v=DKIM1; p=KEY" }] }; },
    deleteDomain: async (id) => { log.push(`rm-domain ${id}`); },
    createAccount: async (a) => { log.push(`account ${a.localPart} pw=${a.password ? "yes" : "no"}`); return { id: `ha-${a.localPart}` }; },
    setPassword: async (id) => { log.push(`password ${id}`); },
    deleteAccount: async (id) => { log.push(`rm-account ${id}`); },
  };
  const B = () => h.client(bob, tB);

  it("adds the domain to the mail server once verified and shows the DKIM record", async () => {
    setHost(fakeHost);
    const rec = (await B().get(`${M}/overview`)).body.domain.records.find((x: { key: string }) => x.key === "verify");
    txt["_office-verify.acmeshop.com"] = [rec.value];
    const r = await B().post(`${M}/domain/check`, {});
    expect(r.body.domain.status).toBe("verified");
    expect(log).toEqual(["domain acmeshop.com"]);
    expect(r.body.domain.records.map((x: { key: string }) => x.key)).toContain("dkim");
  });

  it("creates an active address on the server, sets a password, and removes it again", async () => {
    const r = await B().post(`${M}/mailboxes`, { localPart: "boss", password: "a-long-password" });
    expect(r.status).toBe(201);
    expect(r.body.mailboxes[0]).toMatchObject({ address: "boss@acmeshop.com", status: "active" });
    expect((await B().post(`${M}/mailboxes/${r.body.mailboxes[0].id}/password`, { password: "short" })).status).toBe(400);
    expect((await B().post(`${M}/mailboxes/${r.body.mailboxes[0].id}/password`, { password: "another-long-one" })).status).toBe(204);
    expect((await B().del(`${M}/mailboxes/${r.body.mailboxes[0].id}`)).status).toBe(204);
    expect(log).toEqual(["domain acmeshop.com", "account boss pw=yes", "password ha-boss", "rm-account ha-boss"]);
  });

  it("saves nothing when the mail server refuses", async () => {
    setHost({ ...fakeHost, createAccount: async () => { throw new Error("down"); } });
    expect((await B().post(`${M}/mailboxes`, { localPart: "ghost" })).status).toBeGreaterThanOrEqual(400);
    setHost(undefined);
    expect((await B().get(`${M}/overview`)).body.mailboxes).toEqual([]);
  });
});
