import { useState } from "react";
import { Check, Clock, Mail, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, CopyField, ErrorState, Field, Input, PageHeader, Skeleton, toast } from "@office/ui";
import { useModuleHost, type PageProps } from "@office/ui/module-ui";
import { errorMessage, useLoad, type Overview, type Person } from "./shared.tsx";

/** Company email: connect your own domain, then create addresses on it for the team. */
export function EmailPage(_: PageProps) {
  const host = useModuleHost();
  const ov = useLoad(() => host.api.get<Overview>("/overview"), [host]);
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; address: string } | null>(null);
  const [dropDomain, setDropDomain] = useState(false);

  if (ov.loading && !ov.data) return <><Skeleton className="h-8 w-56" /><Skeleton className="mt-6 h-72" /></>;
  if (ov.error || !ov.data) return <ErrorState error={ov.error} onRetry={() => void ov.reload()} />;
  const o = ov.data;
  const d = o.domain;

  const run = async (fn: () => Promise<Overview | void>, ok?: string) => {
    setBusy(true);
    try { const r = await fn(); if (r) ov.set(r); else await ov.reload(); if (ok) toast.success(ok); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Company email" description="Use your own web address for email, like anna@yourshop.com." />

      {!d && (
        <Card className="grid gap-4 p-5">
          <h2 className="font-semibold">1. Your domain</h2>
          {o.canManage ? (
            <form className="grid gap-3 sm:max-w-md" onSubmit={(e) => { e.preventDefault(); void run(() => host.api.put<Overview>("/domain", { domain }), "Domain added").then(() => setDomain("")); }}>
              <Field label="Your domain" hint="The address of your website without www, for example yourshop.com. You need to own it.">
                {(a) => <Input {...a} required placeholder="yourshop.com" value={domain} onChange={(e) => setDomain(e.target.value)} />}
              </Field>
              <Button type="submit" loading={busy} className="justify-self-start">Continue</Button>
            </form>
          ) : <p className="text-sm text-muted-foreground">The owner of the business hasn't connected a domain yet.</p>}
        </Card>
      )}

      {d && (
        <Card className="mb-4 grid gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Mail className="size-5 text-primary" />
              <div>
                <p className="font-semibold">{d.name}</p>
                <p className="text-sm text-muted-foreground">{d.status === "verified" ? "Your domain is connected." : "Waiting for you to add the records below."}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={d.status === "verified" ? "success" : "warning"}>{d.status === "verified" ? "Connected" : "Not checked yet"}</Badge>
              {o.canManage && <Button variant="outline" size="sm" loading={busy} onClick={() => void run(() => host.api.post<Overview>("/domain/check", {}), "Checked")}>Check now</Button>}
              {o.canManage && <Button variant="ghost" size="sm" onClick={() => setDropDomain(true)}>Remove</Button>}
            </div>
          </div>

          {o.canManage && (
            <div className="grid gap-3">
              <p className="text-sm text-muted-foreground">
                Sign in where you bought your domain (the "DNS" or "DNS records" page) and add these records. It can take a few minutes, sometimes a few hours, before Office sees them. Then press <b>Check now</b>.
              </p>
              {d.records.map((r) => {
                const ok = d.checks[r.key];
                return (
                  <div key={r.key} className="grid gap-2 rounded-md border p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{r.type} record</span>
                      {r.required ? <Badge variant="neutral">Needed first</Badge> : <Badge variant="neutral">For receiving and sending</Badge>}
                      {d.checkedAt && (ok ? <span className="flex items-center gap-1 text-sm text-green-600"><Check className="size-4" /> Found</span> : <span className="flex items-center gap-1 text-sm text-muted-foreground"><Clock className="size-4" /> Not found yet</span>)}
                    </div>
                    <p className="text-sm text-muted-foreground">{r.why}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div><p className="mb-1 text-xs text-muted-foreground">Name / host</p><CopyField value={r.host} label="Copy" /></div>
                      <div><p className="mb-1 text-xs text-muted-foreground">{r.type === "MX" ? `Points to (priority ${r.priority})` : "Value"}</p><CopyField value={r.value} label="Copy" /></div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {d && d.status === "verified" && (
        <Card className="grid gap-4 p-5">
          <h2 className="font-semibold">Email addresses</h2>
          {!o.server?.live && <p className="rounded-md bg-muted p-3 text-sm">Addresses you create now are saved and reserved for you. They start receiving email as soon as Office's mail server is connected.</p>}
          {o.mailboxes.length === 0 && <p className="text-sm text-muted-foreground">No addresses yet.</p>}
          <ul className="divide-y">
            {o.mailboxes.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <p className="font-medium">{m.address}</p>
                  <p className="text-sm text-muted-foreground">{m.userName ?? "Shared address"}{m.displayName ? ` · ${m.displayName}` : ""}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={m.status === "active" ? "success" : "warning"}>{m.status === "active" ? "Active" : "Reserved"}</Badge>
                  {o.canManage && m.status === "active" && <PasswordButton id={m.id} address={m.address} />}
                  {o.canManage && <Button variant="ghost" size="sm" aria-label={`Remove ${m.address}`} onClick={() => setRemoving({ id: m.id, address: m.address })}><Trash2 /></Button>}
                </div>
              </li>
            ))}
          </ul>
          {o.canManage && <NewAddress domain={d.name} live={!!o.server?.live} onCreated={(r) => ov.set(r)} />}
          {o.server && (
            <div className="grid gap-1 rounded-md border p-3 text-sm">
              <p className="font-medium">To read email in an app (Outlook, Apple Mail, your phone)</p>
              <p className="text-muted-foreground">Incoming (IMAP): {o.server.imapHost}, port {o.server.imapPort}, SSL/TLS</p>
              <p className="text-muted-foreground">Outgoing (SMTP): {o.server.smtpHost}, port {o.server.smtpPort}, SSL/TLS</p>
            </div>
          )}
        </Card>
      )}

      <ConfirmDialog open={!!removing} onOpenChange={(v) => !v && setRemoving(null)} confirmLabel="Remove address"
        title={`Remove ${removing?.address ?? ""}?`} description="The address stops working and can be created again later."
        onConfirm={async () => { try { await host.api.del(`/mailboxes/${removing!.id}`); setRemoving(null); await ov.reload(); toast.success("Address removed"); } catch (e) { toast.error(errorMessage(e)); throw e; } }} />
      <ConfirmDialog open={dropDomain} onOpenChange={setDropDomain} confirmLabel="Remove domain"
        title="Remove this domain?" description="You can connect it again later. Remove the email addresses first."
        onConfirm={async () => { try { await host.api.del("/domain"); setDropDomain(false); await ov.reload(); } catch (e) { toast.error(errorMessage(e)); throw e; } }} />
    </>
  );
}

/** Sets a new password for one address; the password goes straight to the mail server and is never kept by Office. */
function PasswordButton({ id, address }: { id: string; address: string }) {
  const host = useModuleHost();
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [saving, setSaving] = useState(false);
  if (!open) return <Button variant="outline" size="sm" onClick={() => setOpen(true)}>Set password</Button>;
  return (
    <form className="flex items-center gap-2" onSubmit={async (e) => {
      e.preventDefault(); setSaving(true);
      try { await host.api.post(`/mailboxes/${id}/password`, { password: pw }); toast.success(`Password set for ${address}`); setOpen(false); setPw(""); }
      catch (err) { toast.error(errorMessage(err)); } finally { setSaving(false); }
    }}>
      <Input type="password" required minLength={10} autoComplete="new-password" aria-label={`New password for ${address}`} placeholder="At least 10 characters" value={pw} onChange={(e) => setPw(e.target.value)} />
      <Button type="submit" size="sm" loading={saving}>Save</Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => { setOpen(false); setPw(""); }}>Cancel</Button>
    </form>
  );
}

function NewAddress({ domain, live, onCreated }: { domain: string; live: boolean; onCreated: (o: Overview) => void }) {
  const host = useModuleHost();
  const people = useLoad(() => host.api.get<Person[]>("/people"), [host]);
  const [password, setPassword] = useState("");
  const [localPart, setLocalPart] = useState("");
  const [userId, setUserId] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <form className="grid gap-3 rounded-md border p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={async (e) => {
      e.preventDefault(); setSaving(true);
      try {
        const person = people.data?.find((p) => p.userId === userId);
        onCreated(await host.api.post<Overview>("/mailboxes", { localPart, userId: userId || null, displayName: person?.name ?? null, ...(live && password ? { password } : {}) }));
        setLocalPart(""); setUserId(""); setPassword(""); toast.success("Address created");
      } catch (err) { toast.error(errorMessage(err)); } finally { setSaving(false); }
    }}>
      <Field label="Address">{(a) => (
        <div className="flex items-center gap-1">
          <Input {...a} required placeholder="anna" value={localPart} onChange={(e) => setLocalPart(e.target.value)} />
          <span className="whitespace-nowrap text-sm text-muted-foreground">@{domain}</span>
        </div>
      )}</Field>
      <Field label="Who is it for?">{(a) => (
        <select {...a} className="h-9 rounded-md border bg-background px-2 text-sm" value={userId} onChange={(e) => setUserId(e.target.value)}>
          <option value="">Shared address (info@, sales@…)</option>
          {people.data?.map((p) => <option key={p.userId} value={p.userId}>{p.name}</option>)}
        </select>
      )}</Field>
      {live && (
        <Field label="First password (optional)" hint="At least 10 characters. You can also set it later.">
          {(a) => <Input {...a} type="password" minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
      )}
      <Button type="submit" loading={saving}><Plus /> Add</Button>
    </form>
  );
}


