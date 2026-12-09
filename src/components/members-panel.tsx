"use client";

import { Check, Copy, Loader2, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

export type Role = "admin" | "createur" | "valide";
export type PanelMember = { email: string; name?: string | null; role: Role; state: "active" | "invited" | "expired"; inviteUntil?: string };
export type Rules = { creatorsPublish: boolean };

const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: "admin", label: "Admin", hint: "Tout, y compris les réseaux et les membres" },
  { id: "createur", label: "Créateur", hint: "Crée les posts et lance les montages" },
  { id: "valide", label: "Valide seulement", hint: "Valide, commente et lit" },
];

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
  return body as T;
}

const send = (url: string, method: string, body?: unknown) =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-line-strong bg-surface px-3 text-[13.5px] outline-none focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]";
const selectClass = "h-8 rounded-lg border border-line-strong bg-surface px-2 text-[13px] outline-none focus:border-accent/60";

const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("fr-CH", { day: "numeric", month: "long" }) : "");

/**
 * The people of a space and their roles (METRI-73): Antoine's Réglages → Clients and a client admin's Réglages →
 * Membres. `api` is the members route; `saveRules` stores whether the creators publish without a validation.
 */
export function MembersPanel({
  label,
  api,
  members,
  rules,
  self,
  saveRules,
  onChanged,
}: {
  label: string;
  api: string;
  members: PanelMember[];
  rules: Rules;
  self?: string;
  saveRules: (r: Rules) => Promise<unknown>;
  onChanged: () => Promise<unknown>;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("createur");
  const [busy, setBusy] = useState("");
  const [link, setLink] = useState<{ email: string; url: string; why: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async (what: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(what);
    try {
      await fn();
      if (ok) toast.success(ok);
      await onChanged();
      return true;
    } catch (e) {
      toast.error("Pas fait", { description: (e as Error).message });
      return false;
    } finally {
      setBusy("");
    }
  };

  const invite = (to = email, as = role) =>
    run(`invite:${to}`, async () => {
      const r = await json<{ link: string; mailed: boolean; mailError?: string }>(await send(api, "POST", { email: to, role: as }));
      setCopied(false);
      if (r.mailed) {
        setLink(null);
        toast.success("Invitation envoyée", { description: `${to} a 7 jours pour se connecter avec son Compte PostMelo.` });
      } else {
        setLink({ email: to, url: r.link, why: r.mailError ? `Le mail n'est pas parti (${r.mailError}).` : "L'envoi de mails n'est pas configuré." });
        toast.success("Invitation prête", { description: "Envoie-lui le lien toi-même : il est valable 7 jours." });
      }
    }).then((ok) => ok && to === email && setEmail(""));
  const changeRole = (m: PanelMember, r: Role) => run(`role:${m.email}`, async () => json(await send(api, "PATCH", { email: m.email, role: r })), "Rôle changé");
  const remove = (m: PanelMember) => run(`out:${m.email}`, async () => json(await send(`${api}?email=${encodeURIComponent(m.email)}`, "DELETE")), m.state === "active" ? "Accès retiré" : "Invitation annulée");
  const toggle = () => run("rules", () => saveRules({ creatorsPublish: !rules.creatorsPublish }), rules.creatorsPublish ? "Les posts des créateurs attendent une validation" : "Les créateurs publient sans validation");

  return (
    <div className="flex flex-col gap-2">
      {members.length ? (
        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line" aria-label={label}>
          {members.map((m) => (
            <li key={m.email} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 basis-48">
                <span className="block truncate">
                  {m.name ? <span className="font-medium">{m.name} · </span> : null}
                  <span className="text-ink-2">{m.email}</span>
                  {self === m.email && <span className="text-ink-3"> (toi)</span>}
                </span>
                {m.state === "invited" && <span className="text-[12px] text-ink-3">Invité, pas encore venu · jusqu&apos;au {day(m.inviteUntil)}</span>}
                {m.state === "expired" && <span className="text-[12px] text-danger">Invitation expirée</span>}
              </span>
              {m.state === "expired" ? (
                <Button size="sm" variant="ghost" disabled={busy === `invite:${m.email}`} onClick={() => void invite(m.email, m.role)}>
                  Renvoyer
                </Button>
              ) : null}
              <select
                className={selectClass}
                value={m.role}
                disabled={busy === `role:${m.email}`}
                onChange={(e) => void changeRole(m, e.target.value as Role)}
                aria-label={`Rôle de ${m.email}`}
              >
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="press grid size-8 place-items-center rounded-md text-ink-3 hover:bg-ink/5 hover:text-danger disabled:opacity-40"
                onClick={() => void remove(m)}
                disabled={busy === `out:${m.email}`}
                aria-label={`Retirer l'accès de ${m.email}`}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-ink-3">Personne pour l&apos;instant.</p>
      )}

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) void invite();
        }}
      >
        <input type="email" className={cn(inputClass, "flex-1 basis-56")} placeholder="personne@exemple.ch" value={email} onChange={(e) => setEmail(e.target.value)} aria-label={`Adresse à inviter (${label})`} />
        <select className={cn(selectClass, "h-9")} value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Rôle de la personne invitée">
          {ROLES.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
        <Button type="submit" size="sm" disabled={!email.trim() || busy === `invite:${email}`}>
          {busy === `invite:${email}` ? <Loader2 className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />}
          Inviter
        </Button>
      </form>
      <p className="text-[12px] text-ink-3">{ROLES.find((r) => r.id === role)?.hint}. L&apos;invitation vaut 7 jours, avec le Compte PostMelo de cette adresse.</p>

      {link && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2 text-[13px]">
          <p className="min-w-0 flex-1 basis-60">
            {link.why} Envoie ce lien à {link.email} :
            <span className="mt-0.5 block truncate font-mono text-[12px] text-ink-2">{link.url}</span>
          </p>
          <Button
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(link.url).then(() => setCopied(true));
            }}
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? "Copié" : "Copier"}
          </Button>
        </div>
      )}

      <label className="mt-1 flex cursor-pointer items-start gap-2.5 text-[13px]">
        <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={rules.creatorsPublish} disabled={busy === "rules"} onChange={() => void toggle()} />
        <span>
          Les créateurs publient sans validation
          <span className="block text-[12px] text-ink-3">Sinon, leurs posts passent par « À valider », pour un admin ou un valideur.</span>
        </span>
      </label>
    </div>
  );
}
