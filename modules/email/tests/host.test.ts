import { describe, expect, it } from "vitest";
import { dkimFromZone, stalwartHost } from "../src/host.ts";

/** A fake mail server: records what it was sent and answers like Stalwart's JMAP endpoint. */
function fake(answer: (method: string, args: any) => unknown, status = 200) {
  const calls: { url: string; auth: string | null; method: string; args: any }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const [[method, args]] = JSON.parse(String(init.body)).methodCalls;
    calls.push({ url, auth: (init.headers as Record<string, string>).authorization ?? null, method, args });
    return new Response(JSON.stringify({ methodResponses: [[method, answer(method, args), "c1"]] }), { status });
  }) as unknown as typeof fetch;
  return { calls, f };
}

describe("dkimFromZone", () => {
  it("finds DKIM records in a zone file, joining split strings", () => {
    const zone = [
      "example.com. IN MX 10 mail.bibidesk.com.",
      'default._domainkey.example.com. 3600 IN TXT "v=DKIM1; k=rsa; " "p=ABC123"',
      'example.com. IN TXT "v=spf1 mx ~all"',
    ].join("\n");
    expect(dkimFromZone(zone)).toEqual([{ host: "default._domainkey.example.com", value: "v=DKIM1; k=rsa; p=ABC123" }]);
  });
  it("returns nothing when there is no DKIM record", () => expect(dkimFromZone("example.com. IN TXT \"hello\"")).toEqual([]));
});

describe("stalwart host", () => {
  it("adds a domain and reads its DKIM records, with the API key", async () => {
    const { calls, f } = fake((m) => (m === "x:Domain/set"
      ? { created: { new1: { id: "d1" } } }
      : { list: [{ dnsZoneFile: 'sel._domainkey.acme.com. IN TXT "v=DKIM1; p=KEY"' }] }));
    const h = stalwartHost("http://stalwart:8080/", "secret-key", f);
    expect(await h.ensureDomain("acme.com")).toEqual({ id: "d1", dkim: [{ host: "sel._domainkey.acme.com", value: "v=DKIM1; p=KEY" }] });
    expect(calls[0]).toMatchObject({ url: "http://stalwart:8080/jmap/", auth: "Bearer secret-key", method: "x:Domain/set" });
    expect(calls[0]!.args.create.new1.name).toBe("acme.com");
    expect(calls[1]).toMatchObject({ method: "x:Domain/get", args: { ids: ["d1"] } });
  });

  it("creates an account with the first password, or without one", async () => {
    const { calls, f } = fake(() => ({ created: { new1: { id: "a1" } } }));
    const h = stalwartHost("http://s", "k", f);
    expect(await h.createAccount({ localPart: "anna", domainId: "d1", displayName: "Anna", password: "a-long-password" })).toEqual({ id: "a1" });
    expect(calls[0]!.args.create.new1).toMatchObject({ "@type": "User", name: "anna", domainId: "d1", description: "Anna", credentials: { pw1: { "@type": "Password", secret: "a-long-password" } } });
    await h.createAccount({ localPart: "info", domainId: "d1", displayName: null, password: null });
    expect(calls[1]!.args.create.new1.credentials).toBeUndefined();
  });

  it("explains refusals in plain words", async () => {
    const h = stalwartHost("http://s", "k", fake(() => ({ notCreated: { new1: { type: "invalidProperties", description: "name already exists" } } })).f);
    await expect(h.createAccount({ localPart: "x", domainId: "d", displayName: null, password: null })).rejects.toThrow(/name already exists/);
    const denied = stalwartHost("http://s", "bad", fake(() => ({}), 401).f);
    await expect(denied.deleteAccount("a1")).rejects.toThrow(/STALWART_API_KEY/);
    const down = stalwartHost("http://s", "k", (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch);
    await expect(down.deleteDomain("d1")).rejects.toThrow(/didn't answer/);
  });

  it("sets a password and deletes; deleting something already gone is fine", async () => {
    const { calls, f } = fake((m, a) => (a.destroy ? { notDestroyed: { a1: { type: "notFound" } } } : { updated: { a1: null } }));
    const h = stalwartHost("http://s", "k", f);
    await h.setPassword("a1", "another-long-one");
    expect(calls[0]!.args.update.a1.credentials.pw1.secret).toBe("another-long-one");
    await expect(h.deleteAccount("a1")).resolves.toBeUndefined();
  });
});
