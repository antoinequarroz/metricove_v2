"use client";

import { KeyRound, Plus, RefreshCw, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { NetworkBadge } from "@/lib/networks";
import { useStore } from "@/lib/store";
import type { Network } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

type Team = {
  label: string;
  source: "app" | "env";
  hint: string;
  createdAt?: string;
  shadowsEnv?: boolean;
  projectId?: string;
  connections: { network?: Network; provider: string; name?: string }[];
  accounts: number;
  error?: string;
};

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
  return body as T;
}

const inputClass =
  "h-10 w-full min-w-0 rounded-lg border border-line-strong bg-surface px-3 text-[14px] outline-none focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]";
const selectClass = "h-9 max-w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[13px] outline-none focus:border-accent/60";

/**
 * Réglages → Comptes et connexions → Équipes treg (METRI-25): add or remove a treg team (name + agent token), see its
 * connections and attach its accounts to a project. The token is checked with treg, stored encrypted, never shown again.
 * The teams of the .env (TREG_TOKENS) are listed too, read-only.
 */
/** `api`: Antoine's teams (/api/settings/treg) or those of the client space shown (/api/space/treg). */
export function TregSection({ delay = 0, api = "/api/settings/treg" }: { delay?: number; api?: string }) {
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState("");
  const projects = useStore((s) => s.projects);
  const reloadApp = useStore((s) => s.load);

  const load = async () => {
    setLoading(true);
    setFailed("");
    try {
      setTeams((await json<{ teams: Team[] }>(await fetch(api, { cache: "no-store" }))).teams);
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const setProject = async (label: string, projectId: string) => {
    try {
      const r = await json<{ teams: Team[] }>(
        await fetch(`${api}/${encodeURIComponent(label)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: projectId || null }) }),
      );
      setTeams(r.teams);
      // The project's accounts changed on the server: the rest of the app reads them again.
      void reloadApp();
      toast.success(projectId ? "Équipe rattachée au projet" : "Équipe détachée du projet", {
        description: projectId ? "Ses comptes y sont ajoutés, et ceux de la prochaine synchronisation aussi." : "Ses comptes restent dans le projet : retirez-les dans Projets si besoin.",
      });
    } catch (e) {
      toast.error("Non enregistré", { description: (e as Error).message });
    }
  };

  const remove = async (t: Team) => {
    if (!window.confirm(`Retirer l'équipe treg « ${t.label} » ? Metricove ne publiera plus avec elle. Ses comptes restent, marqués déconnectés à la prochaine synchronisation.`)) return;
    try {
      setTeams((await json<{ teams: Team[] }>(await fetch(`${api}/${encodeURIComponent(t.label)}`, { method: "DELETE" }))).teams);
      toast.success(`Équipe « ${t.label} » retirée`);
    } catch (e) {
      toast.error("Non retirée", { description: (e as Error).message });
    }
  };

  return (
    <section id="treg" className="rise scroll-mt-4" style={{ animationDelay: `${delay}ms` }}>
      <h2 className="text-[15px] font-semibold">Équipes treg</h2>
      <p className="mt-1.5 text-[13px] text-ink-3">
        treg garde un seul compte par réseau dans chaque équipe : une équipe par jeu de comptes (par exemple perso, ig2). Ajoutez ici le jeton de chaque équipe, sans redémarrer le serveur. Il est vérifié auprès de treg, chiffré, et jamais réaffiché.
      </p>
      <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <span className={cn("min-w-0 text-[12.5px]", failed && !loading ? "text-danger" : "text-ink-3")}>
            {loading && !teams ? "Lecture des équipes…" : failed ? `Illisible : ${failed}` : teams ? `${teams.length} équipe${teams.length > 1 ? "s" : ""}` : ""}
          </span>
          <Button size="sm" variant="ghost" onClick={load} disabled={loading}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
            Relire
          </Button>
        </div>
        {teams && !teams.length && <p className="px-4 py-4 text-[13px] text-ink-3">Aucune équipe treg pour l&apos;instant. Ajoutez la première ci-dessous.</p>}
        {teams?.map((t) => (
          <div key={t.label} className="border-b border-line px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <Users className="size-4 text-ink-3" />
              <span className="text-[13.5px] font-medium">Équipe {t.label}</span>
              <span className="rounded bg-surface-2 px-1.5 py-px font-mono text-[11px] text-ink-3">••••{t.hint}</span>
              {t.source === "env" ? (
                <span className="rounded bg-surface-2 px-1.5 py-px text-[11px] text-ink-3" title="Jeton lu dans TREG_TOKENS du .env du serveur : il se retire là-bas.">
                  .env du serveur
                </span>
              ) : (
                t.shadowsEnv && (
                  <span className="rounded bg-surface-2 px-1.5 py-px text-[11px] text-ink-3" title="Le .env a aussi cette équipe : c'est le jeton de Réglages qui sert.">
                    remplace celle du .env
                  </span>
                )
              )}
              <span className="text-[12px] text-ink-3">
                {t.accounts} compte{t.accounts > 1 ? "s" : ""} importé{t.accounts > 1 ? "s" : ""}
              </span>
              {t.source === "app" && (
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => remove(t)}>
                  <Trash2 className="size-3.5" />
                  Retirer
                </Button>
              )}
            </div>
            {t.error ? (
              <p className="mt-2 text-[12.5px] text-danger">{t.error}</p>
            ) : t.connections.length ? (
              <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label={`Connexions de l'équipe ${t.label}`}>
                {t.connections.map((c, i) => (
                  <li key={i} className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-[12.5px]">
                    {c.network ? <NetworkBadge network={c.network} size="xs" /> : <span className="text-ink-3">{c.provider}</span>}
                    <span className="max-w-[16rem] truncate">{c.name || c.provider}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[12.5px] text-ink-3">Aucune connexion dans treg pour cette équipe : branchez ses réseaux avec « treg connections connect ».</p>
            )}
            <label className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-2">
              Projet
              <select aria-label={`Projet de l'équipe ${t.label}`} className={selectClass} value={t.projectId ?? ""} onChange={(e) => void setProject(t.label, e.target.value)}>
                <option value="">Aucun</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ))}
        <AddTeam api={api} onAdded={setTeams} existing={teams?.filter((t) => t.source === "app").map((t) => t.label) ?? []} />
      </div>
    </section>
  );
}

function AddTeam({ api, onAdded, existing }: { api: string; onAdded: (t: Team[]) => void; existing: string[] }) {
  const [label, setLabel] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const clean = label.trim().toLowerCase();
  const labelOk = /^[a-z0-9][a-z0-9_]{0,23}$/.test(clean);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await json<{ teams: Team[] }>(await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label: clean, token }) }));
      setToken("");
      setLabel("");
      onAdded(r.teams);
      toast.success(`Équipe « ${clean} » ajoutée`, { description: "Cliquez sur « Synchroniser » dans Comptes pour importer ses comptes." });
    } catch (err) {
      toast.error("Équipe non ajoutée", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={add} className="flex flex-col gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12.5px] font-medium text-ink-2">Nom de l&apos;équipe</span>
          <input aria-label="Nom de l'équipe treg" autoComplete="off" spellCheck={false} maxLength={24} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="ig2" className={inputClass} />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[12.5px] font-medium text-ink-2">Jeton de l&apos;équipe</span>
          <input
            type="password"
            aria-label="Jeton de l'équipe treg"
            autoComplete="off"
            spellCheck={false}
            maxLength={400}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Jeton donné par treg"
            className={cn(inputClass, "font-mono text-[12.5px]")}
          />
        </label>
      </div>
      <p className="text-[12px] text-ink-3">
        Dans un terminal, connecté à la bonne équipe treg : « treg org agent-new metricove » affiche le jeton une seule fois. Collez-le ici vous-même, jamais dans un chat.
        {clean && !labelOk ? " Le nom : lettres minuscules, chiffres ou _, 24 au plus." : ""}
        {existing.includes(clean) ? " Cette équipe existe déjà." : ""}
      </p>
      <div>
        <Button variant="primary" disabled={busy || !labelOk || existing.includes(clean) || token.trim().length < 16}>
          {busy ? <KeyRound className="size-4" /> : <Plus className="size-4" />}
          {busy ? "Vérification auprès de treg…" : "Ajouter l'équipe"}
        </Button>
      </div>
    </form>
  );
}
