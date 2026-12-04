"use client";

import { Check, Copy, KeyRound, Plus, Server, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

type Token = { id: string; name: string; kind: "cloud" | "mac"; hint: string; createdAt: string; lastUsedAt?: string; revokedAt?: string };
type Claude = { set: false } | { set: true; mode: "account" | "api-key"; hint: string; updatedAt: string };
type AiMachineView = { machine: "mac" | "cloud"; state: "ok" | "auth" | "limit" | "unknown"; okAt?: string; error?: { at: string; kind: "auth" | "limit"; text: string } };
type AiStatus = { machines: AiMachineView[]; summary: { state: AiMachineView["state"]; label: string } };
type Overview = { tokens: Token[]; claude: Claude; ai?: AiStatus };

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
  return body as T;
}

const inputClass =
  "h-10 w-full min-w-0 rounded-lg border border-line-strong bg-surface px-3 text-[14px] outline-none focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]";
const selectClass = "h-10 rounded-lg border border-line-strong bg-surface px-2.5 text-[14px] outline-none focus:border-accent/60";
const when = (iso: string) => new Date(iso).toLocaleString("fr-CH", { dateStyle: "medium", timeStyle: "short" });

/**
 * Réglages → IA et vidéos → Machines de rendu (METRI-69): a token for each render machine (revocable), and the
 * connection of Claude the cloud machines get with their jobs. Secrets are typed here and never shown again.
 */
export function WorkerSection({ delay = 0 }: { delay?: number }) {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState("");
  const load = () =>
    fetch("/api/settings/workers", { cache: "no-store" })
      .then((r) => json<Overview>(r))
      .then(setData)
      .catch((e: Error) => setFailed(e.message));
  useEffect(() => {
    void load();
  }, []);

  return (
    <section id="machines" className="rise scroll-mt-4" style={{ animationDelay: `${delay}ms` }}>
      <h2 className="text-[15px] font-semibold">Machines de rendu</h2>
      <p className="mt-1.5 text-[13px] text-ink-3">
        Chaque machine qui fait les vidéos (le cloud, un Mac) a son propre jeton : il n&apos;ouvre que le travail des vidéos, jamais le reste de Metricove, et se révoque d&apos;un clic. Les machines cloud reçoivent la connexion de Claude avec chaque tâche : rien à installer ni à remplir sur elles.
      </p>
      <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        {!data ? (
          <p className="p-4 text-[13px] text-ink-3">{failed ? `Illisible : ${failed}` : "Lecture…"}</p>
        ) : (
          <>
            {data.ai && <ClaudeStatus ai={data.ai} />}
            <ClaudeConnection claude={data.claude} onChanged={(claude) => setData((d) => (d ? { ...d, claude } : d))} />
            <Tokens tokens={data.tokens} reload={load} />
          </>
        )}
      </div>
    </section>
  );
}

const STATE_TEXT: Record<AiMachineView["state"], string> = {
  ok: "Connecté",
  limit: "Limite de l'abonnement atteinte",
  auth: "Connexion refusée",
  unknown: "Pas encore utilisé",
};

/**
 * State of the connection of Claude (METRI-24), per machine, as the last jobs show it: the last time Claude answered,
 * and the last refused login or reached limit. Nothing is called to find out: the next job that uses Claude tells.
 */
function ClaudeStatus({ ai }: { ai: AiStatus }) {
  return (
    <div id="claude-status" className="flex flex-col gap-2.5 border-b border-line p-4">
      <span className="text-[12.5px] font-medium text-ink-2">État de Claude</span>
      <ul className="flex flex-col gap-2" aria-label="État de la connexion de Claude">
        {ai.machines.map((m) => (
          <li key={m.machine} className="flex flex-col gap-1 text-[12.5px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("size-2 shrink-0 rounded-full", m.state === "ok" ? "bg-ok" : m.state === "unknown" ? "bg-line-strong" : m.state === "limit" ? "bg-warn" : "bg-danger")} />
              <span className="font-medium">{m.machine === "mac" ? "Mac" : "Cloud"}</span>
              <span className={cn(m.state === "auth" ? "text-danger" : m.state === "limit" ? "text-warn" : "text-ink-2")}>{STATE_TEXT[m.state]}</span>
              {m.okAt && <span className="text-ink-3">· a répondu le {when(m.okAt)}</span>}
            </div>
            {m.error && (
              <p className="pl-4 text-ink-3">
                {when(m.error.at)} : {m.error.text}
                {/[.!?…]$/.test(m.error.text) ? "" : "."}
                {m.error.kind === "auth"
                  ? m.machine === "mac"
                    ? /\/login/.test(m.error.text)
                      ? ""
                      : " Sur le Mac, lance « claude » dans un terminal puis /login."
                    : " Colle une nouvelle connexion ci-dessous."
                  : /limite/i.test(m.error.text)
                    ? ""
                    : " Les vidéos reprennent quand la limite se réinitialise."}
              </p>
            )}
          </li>
        ))}
      </ul>
      <p className="text-[12px] text-ink-3">D&apos;après les dernières vidéos : le prochain montage qui appelle Claude met cet état à jour.</p>
    </div>
  );
}

function ClaudeConnection({ claude, onChanged }: { claude: Claude; onChanged: (c: Claude) => void }) {
  const [mode, setMode] = useState<"account" | "api-key">(claude.set ? claude.mode : "account");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await json<{ claude: Claude }>(await fetch("/api/settings/workers/claude", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode, secret }) }));
      setSecret("");
      onChanged(r.claude);
      toast.success("Connexion de Claude enregistrée", { description: "Les machines cloud la reçoivent avec leur prochaine tâche." });
    } catch (err) {
      toast.error("Connexion non enregistrée", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm("Retirer la connexion de Claude des machines cloud ? Elles n'auront plus que la leur, si elles en ont une.")) return;
    try {
      const r = await json<{ claude: Claude }>(await fetch("/api/settings/workers/claude", { method: "DELETE" }));
      onChanged(r.claude);
      toast.success("Connexion de Claude retirée");
    } catch (err) {
      toast.error("Non retirée", { description: (err as Error).message });
    }
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-2">
        <span className={cn("size-2 rounded-full", claude.set ? "bg-ok" : "bg-warn")} />
        {claude.set ? (
          <span>
            Connexion de Claude : {claude.mode === "account" ? "abonnement" : "clé API"} se terminant par « {claude.hint} », enregistrée le {when(claude.updatedAt)}. Chiffrée, jamais réaffichée.
          </span>
        ) : (
          <span>Aucune connexion de Claude ici : une machine cloud sans la sienne laisse les vidéos au Mac.</span>
        )}
        {claude.set && (
          <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={remove}>
            <Trash2 className="size-3.5" />
            Retirer
          </Button>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] font-medium text-ink-2">Connexion</span>
          <select aria-label="Type de connexion de Claude" className={selectClass} value={mode} onChange={(e) => setMode(e.target.value as "account" | "api-key")}>
            <option value="account">Abonnement Claude</option>
            <option value="api-key">Clé API (à l&apos;usage)</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[12.5px] font-medium text-ink-2">{mode === "account" ? "Jeton de « claude setup-token »" : "Clé API Anthropic"}</span>
          <input
            type="password"
            aria-label="Secret de la connexion de Claude"
            autoComplete="off"
            spellCheck={false}
            maxLength={400}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={claude.set ? "Colle un nouveau secret pour la remplacer" : mode === "account" ? "sk-ant-oat01-…" : "sk-ant-api03-…"}
            className={cn(inputClass, "font-mono text-[12.5px]")}
          />
        </label>
      </div>
      <p className="text-[12px] text-ink-3">
        {mode === "account" ? "Sur ton Mac, lance « claude setup-token » dans un terminal et colle ici le jeton qu'il affiche. " : ""}
        Tape-le toi-même ici, jamais dans un chat. Il part seulement avec les tâches qui appellent Claude, vers une machine cloud qui a son propre jeton.
      </p>
      <div>
        <Button variant="primary" disabled={busy || secret.trim().length < 20}>
          <KeyRound className="size-4" />
          {busy ? "Enregistrement…" : claude.set ? "Remplacer" : "Enregistrer"}
        </Button>
      </div>
    </form>
  );
}

function Tokens({ tokens, reload }: { tokens: Token[]; reload: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"cloud" | "mac">("cloud");
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ token: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await json<{ token: string; info: Token }>(await fetch("/api/settings/workers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, kind }) }));
      setFresh({ token: r.token, name: r.info.name });
      setCopied(false);
      setName("");
      await reload();
    } catch (err) {
      toast.error("Jeton non créé", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (t: Token) => {
    if (!window.confirm(`Révoquer le jeton de « ${t.name} » ? Cette machine ne pourra plus rien demander à Metricove.`)) return;
    try {
      await json(await fetch(`/api/settings/workers/${t.id}`, { method: "DELETE" }));
      toast.success(`Jeton de « ${t.name} » révoqué`);
      await reload();
    } catch (err) {
      toast.error("Non révoqué", { description: (err as Error).message });
    }
  };
  const forget = async (t: Token) => {
    try {
      await json(await fetch(`/api/settings/workers/${t.id}?forget=1`, { method: "DELETE" }));
      await reload();
    } catch (err) {
      toast.error("Non retiré", { description: (err as Error).message });
    }
  };
  const copy = async () => {
    if (!fresh) return;
    await navigator.clipboard.writeText(`METRICOVE_API_TOKEN=${fresh.token}`);
    setCopied(true);
  };
  return (
    <div className="border-t border-line">
      {fresh && (
        <div className="border-b border-line bg-surface-2/60 p-4">
          <p className="text-[13px] font-medium">Jeton de « {fresh.name} » : copie-le maintenant, il ne sera plus jamais affiché.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg border border-line-strong bg-surface px-3 py-2 font-mono text-[12px]" aria-label="Nouveau jeton">
              METRICOVE_API_TOKEN={fresh.token}
            </code>
            <Button size="sm" onClick={copy}>
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Copié" : "Copier"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
              C&apos;est noté
            </Button>
          </div>
          <p className="mt-2 text-[12px] text-ink-3">Machine cloud : c&apos;est la seule ligne de son fichier ~/metricove-worker.env. Mac : remplace la ligne API_TOKEN=… de son fichier de secrets.</p>
        </div>
      )}
      {tokens.length > 0 && (
        <ul className="divide-y divide-line">
          {tokens.map((t) => (
            <li key={t.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5", t.revokedAt && "opacity-60")}>
              <Server className="size-4 shrink-0 text-ink-3" />
              <span className="text-[13.5px] font-medium">{t.name}</span>
              <span className="rounded bg-surface-2 px-1.5 py-px text-[11px] text-ink-3">{t.kind === "cloud" ? "cloud" : "Mac"}</span>
              <span className="font-mono text-[11.5px] text-ink-3">…{t.hint}</span>
              <span className="min-w-0 flex-1 text-[12px] text-ink-3">
                {t.revokedAt ? `révoqué le ${when(t.revokedAt)}` : t.lastUsedAt ? `vu le ${when(t.lastUsedAt)}` : `créé le ${when(t.createdAt)}, jamais utilisé`}
              </span>
              {t.revokedAt ? (
                <Button size="sm" variant="ghost" onClick={() => forget(t)}>
                  Retirer de la liste
                </Button>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => revoke(t)}>
                  Révoquer
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={create} className={cn("flex flex-wrap items-end gap-2 p-4", tokens.length > 0 && "border-t border-line")}>
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1.5">
          <span className="text-[12.5px] font-medium text-ink-2">Nouvelle machine</span>
          <input aria-label="Nom de la machine" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Par ex. VPS cloud, MacBook" className={inputClass} />
        </label>
        <select aria-label="Type de machine" className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as "cloud" | "mac")}>
          <option value="cloud">Cloud</option>
          <option value="mac">Mac</option>
        </select>
        <Button disabled={busy || !name.trim()}>
          <Plus className="size-4" />
          Créer le jeton
        </Button>
      </form>
    </div>
  );
}
