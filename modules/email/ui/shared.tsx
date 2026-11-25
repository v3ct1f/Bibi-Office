import { useCallback, useEffect, useRef, useState } from "react";

export interface DnsRecord { key: "verify" | "mx" | "spf" | "dkim" | "dmarc"; type: "TXT" | "MX"; host: string; value: string; priority?: number; why: string; required: boolean }
export interface Overview {
  canManage: boolean;
  server: { mx: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number; live: boolean } | null;
  domain: { id: string; name: string; status: "pending" | "verified"; verifiedAt: string | null; checkedAt: string | null; checks: Partial<Record<"verify" | "mx" | "spf" | "dkim" | "dmarc", boolean>>; records: DnsRecord[] } | null;
  mailboxes: { id: string; address: string; localPart: string; displayName: string | null; userId: string | null; userName: string | null; status: "active" | "reserved"; createdAt: string }[];
}
export interface Person { userId: string; name: string; email: string }

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({ loading: true });
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await run();
      if (n === seq.current) setState({ data, loading: false });
    } catch (error) {
      if (n === seq.current) setState({ error, loading: false });
    }
  }, [run]);
  useEffect(() => { void reload(); }, [reload]);
  return { ...state, reload, set: (data: T) => setState({ data, loading: false }) };
}

