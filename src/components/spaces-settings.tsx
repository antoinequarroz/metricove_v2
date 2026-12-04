"use client";

import { ArrowRightLeft, ExternalLink, Loader2, Plus, Trash2, UserPlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

type Member = { email: string; spaceId: string; name?: string | null; role: string; createdAt: string };
type Space = {
  id: string;
  name: string;
  createdAt: string;
  main: boolean;
  members: Member[];
  projects: { id: string; name: string; hue: number }[];
  accounts: number;
  posts: number;
  media: number;
};
type Moved = { accounts: number; posts: number; media: number; keptPosts: number };

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
  return body as T;
}

const send = (url: string, method: string, body?: unknown) =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-line-strong bg-surface px-3 text-[13.5px] outline-none focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/**
 * Réglages → Clients (METRI-72): one space per client. A client enters theirs with the Compte PostMelo, at an address
 * added here, and sees only its projects, accounts, media and posts. Antoine moves a project into it and can open it.
 */
export function SpacesSection({ delay = 0 }: { delay?: number }) {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [failed, setFailed] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);

  const load = () =>
    fetch("/api/settings/spaces")
      .then((r) => json<{ spaces: Space[] }>(r))
      .then((d) => setSpaces(d.spaces))
      .catch((e: Error) => setFailed(e.message));

  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    setCreating(true);
    try {
      await json(await send("/api/settings/spaces", "POST", { name }));
      setName("");
      toast.success("Espace créé", { description: "Ajoute l'adresse de ton client, puis déplace son projet." });
      await load();
    } catch (e) {
      toast.error("Pas créé", { description: (e as Error).message });
    } finally {
      setCreating(false);
    }
  };

  return (
    <section id="espaces" className="rise scroll-mt-4" style={{ animationDelay: `${delay}ms` }}>
      <h2 className="text-[15px] font-semibold">Espaces clients</h2>
      <p className="mt-1.5 text-[13px] text-ink-3">
        Chaque client a son espace : il n&apos;y voit que ses projets, ses comptes, ses médias et ses posts. Il y entre avec son Compte PostMelo, à
        l&apos;adresse que tu ajoutes ici. Tes réglages, tes clés et ton Mac restent à toi.
      </p>
      <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        {!spaces ? (
          <p className="p-4 text-[13px] text-ink-3">{failed ? `Illisible : ${failed}` : "Lecture…"}</p>
        ) : (
          <div className="flex flex-col divide-y divide-line">
            {spaces.map((s) => (
              <SpaceRow key={s.id} space={s} spaces={spaces} onChanged={load} />
            ))}
            <form
              className="flex flex-wrap items-center gap-2 bg-surface-2/40 p-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) void create();
              }}
            >
              <input className={cn(inputClass, "flex-1 basis-52")} placeholder="Nom du client (ex. Carnadzons)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nom du nouveau client" />
              <Button type="submit" variant="primary" disabled={!name.trim() || creating}>
                {creating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                Nouveau client
              </Button>
            </form>
          </div>
        )}
      </div>
    </section>
  );
}

function SpaceRow({ space, spaces, onChanged }: { space: Space; spaces: Space[]; onChanged: () => Promise<unknown> }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState("");
  const [moving, setMoving] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const others = spaces.filter((x) => x.id !== space.id).flatMap((x) => x.projects.map((p) => ({ ...p, from: x })));
  const pick = others.find((p) => p.id === moving);
  const empty = !space.projects.length && !space.accounts && !space.posts && !space.media;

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

  const addMember = () =>
    run("member", async () => json(await send(`/api/settings/spaces/${space.id}/members`, "POST", { email })), "Accès ajouté").then((ok) => ok && setEmail(""));
  const removeMember = (m: Member) => run(`out:${m.email}`, async () => json(await send(`/api/settings/spaces/${space.id}/members?email=${encodeURIComponent(m.email)}`, "DELETE")), "Accès retiré");
  const move = () =>
    pick &&
    run("move", async () => {
      const { moved } = await json<{ moved: Moved }>(await send(`/api/settings/spaces/${space.id}/projects`, "POST", { projectId: pick.id }));
      toast.success(`« ${pick.name} » déplacé`, {
        description: `${plural(moved.accounts, "compte")}, ${plural(moved.posts, "post")} et ${plural(moved.media, "média")} avec lui.${
          moved.keptPosts ? ` ${plural(moved.keptPosts, "post")} partagé${moved.keptPosts > 1 ? "s" : ""} avec d'autres comptes reste${moved.keptPosts > 1 ? "nt" : ""} dans « ${pick.from.name} ».` : ""
        }`,
      });
    }).then((ok) => ok && setMoving(""));
  const rename = () =>
    renaming !== null &&
    run("rename", async () => json(await send(`/api/settings/spaces/${space.id}`, "PATCH", { name: renaming })), "Renommé").then((ok) => ok && setRenaming(null));
  const remove = () => run("delete", async () => json(await send(`/api/settings/spaces/${space.id}`, "DELETE")), "Espace supprimé");
  const open = async () => {
    setBusy("open");
    try {
      await json(await send("/api/settings/view", "POST", { spaceId: space.id }));
      window.location.assign("/calendar");
    } catch (e) {
      setBusy("");
      toast.error("Pas ouvert", { description: (e as Error).message });
    }
  };

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {renaming !== null ? (
          <form
            className="flex min-w-0 flex-1 items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (renaming.trim()) void rename();
            }}
          >
            <input className={cn(inputClass, "max-w-xs")} value={renaming} onChange={(e) => setRenaming(e.target.value)} aria-label="Nouveau nom" autoFocus />
            <Button type="submit" size="sm" variant="primary" disabled={!renaming.trim() || busy === "rename"}>
              Enregistrer
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(null)}>
              Annuler
            </Button>
          </form>
        ) : (
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
              <span className="truncate">{space.name}</span>
              {space.main && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">Ton espace</span>}
            </p>
            <p className="mt-0.5 text-[12.5px] text-ink-3">
              {plural(space.projects.length, "projet")} · {plural(space.accounts, "compte")} · {plural(space.posts, "post")} · {plural(space.media, "média")}
            </p>
          </div>
        )}
        {!space.main && renaming === null && (
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => setRenaming(space.name)}>
              Renommer
            </Button>
            {empty && (
              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(true)} aria-label={`Supprimer l'espace ${space.name}`}>
                <Trash2 className="size-3.5" />
              </Button>
            )}
            <Button size="sm" onClick={open} disabled={busy === "open"}>
              {busy === "open" ? <Loader2 className="size-3.5 animate-spin" /> : <ExternalLink className="size-3.5" />}
              Ouvrir
            </Button>
          </div>
        )}
      </div>

      {confirmDelete && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/25 bg-danger/[0.06] px-3 py-2 text-[13px]">
          <p className="min-w-0 flex-1">Supprimer l&apos;espace « {space.name} » ? Les personnes qui y entraient perdent leur accès.</p>
          <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
            Annuler
          </Button>
          <Button size="sm" className="!bg-danger !text-white" disabled={busy === "delete"} onClick={() => void remove().then(() => setConfirmDelete(false))}>
            Supprimer
          </Button>
        </div>
      )}

      {space.projects.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`Projets de ${space.name}`}>
          {space.projects.map((p) => (
            <li key={p.id} className="flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12.5px]">
              <span className="size-2 rounded-full" style={{ background: `oklch(0.68 0.14 ${p.hue})` }} />
              {p.name}
            </li>
          ))}
        </ul>
      )}

      {!space.main && (
        <>
          <div className="flex flex-col gap-1.5">
            <p className="text-[12.5px] font-medium text-ink-2">Qui entre dans cet espace</p>
            {space.members.length ? (
              <ul className="flex flex-col gap-1">
                {space.members.map((m) => (
                  <li key={m.email} className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">
                      {m.name ? <span className="font-medium">{m.name} · </span> : null}
                      <span className="text-ink-2">{m.email}</span>
                    </span>
                    <button
                      type="button"
                      className="press grid size-8 place-items-center rounded-md text-ink-3 hover:bg-ink/5 hover:text-danger disabled:opacity-40"
                      onClick={() => removeMember(m)}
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
                if (email.trim()) void addMember();
              }}
            >
              <input type="email" className={cn(inputClass, "flex-1 basis-56")} placeholder="client@exemple.ch" value={email} onChange={(e) => setEmail(e.target.value)} aria-label={`Adresse à ajouter à ${space.name}`} />
              <Button type="submit" size="sm" disabled={!email.trim() || busy === "member"}>
                <UserPlus className="size-3.5" />
                Ajouter
              </Button>
            </form>
          </div>

          {others.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-[12.5px] font-medium text-ink-2">Déplacer un projet ici</p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="h-9 min-w-0 flex-1 basis-56 rounded-lg border border-line-strong bg-surface px-2.5 text-[13.5px] outline-none focus:border-accent/60"
                  value={moving}
                  onChange={(e) => setMoving(e.target.value)}
                  aria-label={`Projet à déplacer dans ${space.name}`}
                >
                  <option value="">Choisir un projet…</option>
                  {others.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (dans {p.from.main ? "ton espace" : p.from.name})
                    </option>
                  ))}
                </select>
              </div>
              {pick && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2 text-[13px]">
                  <p className="min-w-0 flex-1">
                    « {pick.name} » passe dans l&apos;espace de {space.name}, avec ses comptes, leurs posts et leurs médias. {pick.from.main ? "Tu ne le verras plus dans ton espace, mais tu peux ouvrir celui du client." : ""}
                  </p>
                  <Button size="sm" variant="ghost" onClick={() => setMoving("")}>
                    Annuler
                  </Button>
                  <Button size="sm" variant="primary" disabled={busy === "move"} onClick={() => void move()}>
                    {busy === "move" ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRightLeft className="size-3.5" />}
                    Déplacer
                  </Button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
