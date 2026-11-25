import { moduleErrors as E } from "@office/sdk";

/**
 * The mail server that really holds the mailboxes (Stalwart). Office only tells it which domains and accounts exist.
 * Configured with STALWART_URL (where the API reaches it, e.g. http://stalwart:8080) and STALWART_API_KEY.
 * Without both, addresses are only reserved in Office.
 */
export interface DkimRecord { host: string; value: string }
export interface MailHost {
  /** Adds a domain to the mail server; returns its id and the DKIM records the owner must publish. */
  ensureDomain(name: string): Promise<{ id: string; dkim: DkimRecord[] }>;
  deleteDomain(id: string): Promise<void>;
  createAccount(a: { localPart: string; domainId: string; displayName: string | null; password: string | null }): Promise<{ id: string }>;
  setPassword(accountId: string, password: string): Promise<void>;
  deleteAccount(id: string): Promise<void>;
}

type Fetch = typeof fetch;
const USING = ["urn:ietf:params:jmap:core", "urn:stalwart:jmap"];

/** DKIM TXT lines out of a zone file: `sel._domainkey.example.com. IN TXT "v=DKIM1; k=rsa; p=..."`. */
export function dkimFromZone(zone: string): DkimRecord[] {
  const out: DkimRecord[] = [];
  for (const line of zone.split(/\r?\n/)) {
    const m = /^(\S*_domainkey\S*?)\.?\s+(?:\d+\s+)?(?:IN\s+)?TXT\s+(.+)$/i.exec(line.trim());
    if (!m) continue;
    const value = [...m[2]!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]).join("") || m[2]!.trim();
    out.push({ host: m[1]!, value });
  }
  return out;
}

export function stalwartHost(baseUrl: string, apiKey: string, fetchFn: Fetch = fetch): MailHost {
  const url = `${baseUrl.replace(/\/+$/, "")}/jmap/`;
  async function call(method: string, args: Record<string, unknown>): Promise<Record<string, any>> {
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ using: USING, methodCalls: [[method, args, "c1"]] }), signal: AbortSignal.timeout(15_000),
      });
    } catch { throw E.badRequest("The mail server didn't answer. Try again in a moment."); }
    if (res.status === 401 || res.status === 403) throw E.badRequest("Office isn't allowed to use the mail server. Check STALWART_API_KEY.");
    if (!res.ok) throw E.badRequest(`The mail server answered with an error (${res.status}).`);
    const body = (await res.json().catch(() => null)) as { methodResponses?: [string, Record<string, any>, string][] } | null;
    const r = body?.methodResponses?.[0];
    if (!r) throw E.badRequest("The mail server's answer wasn't understood.");
    if (r[0] === "error") throw E.badRequest(`The mail server refused: ${r[1]?.description ?? r[1]?.type ?? "unknown reason"}.`);
    return r[1];
  }
  const created = (r: Record<string, any>, what: string) => {
    const bad = r.notCreated?.new1;
    if (bad) throw E.badRequest(`The mail server refused the ${what}: ${bad.description ?? bad.type ?? "unknown reason"}.`);
    const id = r.created?.new1?.id;
    if (typeof id !== "string") throw E.badRequest("The mail server's answer wasn't understood.");
    return id;
  };
  const destroyed = (r: Record<string, any>, id: string) => {
    const bad = r.notDestroyed?.[id];
    if (bad && bad.type !== "notFound") throw E.badRequest(`The mail server refused: ${bad.description ?? bad.type}.`);
  };

  return {
    async ensureDomain(name) {
      const id = created(await call("x:Domain/set", {
        create: { new1: { name, certificateManagement: { "@type": "Manual" }, dnsManagement: { "@type": "Manual" }, dkimManagement: { "@type": "Automatic" } } },
      }), "domain");
      const got = await call("x:Domain/get", { ids: [id], properties: ["dnsZoneFile"] });
      const zone = got.list?.[0]?.dnsZoneFile;
      return { id, dkim: typeof zone === "string" ? dkimFromZone(zone) : [] };
    },
    async deleteDomain(id) { destroyed(await call("x:Domain/set", { destroy: [id] }), id); },
    async createAccount(a) {
      const id = created(await call("x:Account/set", {
        create: {
          new1: {
            "@type": "User", name: a.localPart, domainId: a.domainId, ...(a.displayName ? { description: a.displayName } : {}),
            ...(a.password ? { credentials: { pw1: { "@type": "Password", secret: a.password } } } : {}),
          },
        },
      }), "address");
      return { id };
    },
    async setPassword(id, password) {
      const r = await call("x:Account/set", { update: { [id]: { credentials: { pw1: { "@type": "Password", secret: password } } } } });
      const bad = r.notUpdated?.[id];
      if (bad) throw E.badRequest(`The mail server refused the password: ${bad.description ?? bad.type ?? "unknown reason"}.`);
    },
    async deleteAccount(id) { destroyed(await call("x:Account/set", { destroy: [id] }), id); },
  };
}

let current: MailHost | null | undefined;
const fromEnv = () => (process.env.STALWART_URL && process.env.STALWART_API_KEY ? stalwartHost(process.env.STALWART_URL, process.env.STALWART_API_KEY) : null);
/** The configured mail server, or null (addresses are then only reserved). */
export const getHost = (): MailHost | null => (current === undefined ? fromEnv() : current);
/** For tests: replace the mail server (null = none; undefined = back to the environment). */
export const setHost = (h: MailHost | null | undefined) => { current = h; };
