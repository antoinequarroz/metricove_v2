import "server-only";
import { getSetting, listAccounts, listProjects, saveProject, setSetting } from "./db";
import { currentSpace, MAIN_SPACE } from "./space";
import { seal, unseal } from "./worker-secrets";
import type { Network } from "@/lib/types";

// treg teams set in Réglages (METRI-25), instead of TREG_TOKENS in the .env and a restart. treg keeps one account per
// network and per team, so each set of accounts is a team with its own agent token. The tokens are stored encrypted
// (AES-256-GCM, the key of the render machines' secrets: METRICOVE_SECRETS_KEY or DATA_DIR/secrets.key) and never go
// back to the browser: Réglages only sees the label, the last 4 characters and the team's connections. The .env
// (TREG_TOKEN, TREG_TOKENS) is still read, after the teams of the app: a label set in both uses the app's token.
// Kept per space: each client space has its own teams (METRI-72 → espaces clients). A label is unique across all spaces
// (it is part of account ids and names the token the scheduler publishes with).

type Sealed = ReturnType<typeof seal>;
type StoredTeam = { label: string; sealed: Sealed; hint: string; createdAt: string };
type Stored = Record<string, StoredTeam[]>;

const SETTING = "tregTeams";
/** Team label → project id: the accounts of the team join that project (set for the app's teams and the .env's). */
const PROJECTS = "tregTeamProjects";
/** Antoine's teams were stored under "default" before the spaces: they are his. */
const LEGACY = "default";
const spaceKey = (space: string) => (space === MAIN_SPACE ? LEGACY : space);
/** The space a request works in; the scheduler (no space) sees every space's teams. */
const here = () => currentSpace();
/** A label becomes part of account ids (treg-<label>-<network>-…): letters, digits and _ (a - would let "ig" match "ig-2"). */
export const TEAM_LABEL = /^[a-z0-9][a-z0-9_]{0,23}$/;
const TOKEN = /^[A-Za-z0-9_\-.:=+/]{16,400}$/;

const tregBase = () => (process.env.TREG_URL ?? "https://treg.to").replace(/\/+$/, "");
const everySpace = (): StoredTeam[] => Object.values(getSetting<Stored>(SETTING) ?? {}).flat();
/** The teams of the current space; every space's for the scheduler and the render machines. */
const stored = (): StoredTeam[] => {
  const space = here();
  return space ? (getSetting<Stored>(SETTING)?.[spaceKey(space)] ?? []) : everySpace();
};
const save = (teams: StoredTeam[]) => {
  const space = here() ?? MAIN_SPACE;
  setSetting(SETTING, { ...(getSetting<Stored>(SETTING) ?? {}), [spaceKey(space)]: teams });
};
/** The .env's teams are Antoine's: a client space never sees nor uses them. */
const envHere = () => {
  const space = here();
  return !space || space === MAIN_SPACE ? envTregTokens() : new Map<string, string>();
};
const projectsOf = () => getSetting<Record<string, string>>(PROJECTS) ?? {};

/** The tokens of the .env, as before: TREG_TOKEN (team "main") and TREG_TOKENS=label:token,… */
export function envTregTokens(env: Record<string, string | undefined> = process.env): Map<string, string> {
  const map = new Map<string, string>();
  if (env.TREG_TOKEN?.trim()) map.set("main", env.TREG_TOKEN.trim());
  for (const entry of (env.TREG_TOKENS ?? "").split(",")) {
    const i = entry.indexOf(":");
    if (i > 0 && entry.slice(i + 1).trim()) map.set(entry.slice(0, i).trim(), entry.slice(i + 1).trim());
  }
  return map;
}

/** The app's teams, label → token. A token that can no longer be read (key changed) is left out and logged. */
export function appTregTokens(): Map<string, string> {
  const map = new Map<string, string>();
  for (const t of stored()) {
    try {
      map.set(t.label, unseal(t.sealed));
    } catch (e) {
      console.error(`[treg] jeton de l'équipe ${t.label} illisible (METRICOVE_SECRETS_KEY ou secrets.key changé ?) :`, (e as Error).message);
    }
  }
  return map;
}

/** Every team Metricove publishes with: the app's first, then the .env's that the app does not have. */
export function allTregTokens(): Map<string, string> {
  const map = appTregTokens();
  for (const [label, token] of envHere()) if (!map.has(label)) map.set(label, token);
  return map;
}

type Conn = { id?: string | number; name?: string; provider?: string };

/** A team's connections in treg, or why they cannot be read. */
async function readConnections(token: string): Promise<{ conns: Conn[] } | { error: string }> {
  try {
    const res = await fetch(`${tregBase()}/connections`, { headers: { "X-Treg-Token": token }, signal: AbortSignal.timeout(20_000) });
    if (res.status === 401 || res.status === 403) return { error: "treg refuse ce jeton (inconnu ou révoqué)" };
    if (!res.ok) return { error: `treg répond ${res.status}` };
    const body = (await res.json()) as Conn[] | { connections?: Conn[]; items?: Conn[] };
    return { conns: Array.isArray(body) ? body : (body.connections ?? body.items ?? []) };
  } catch (e) {
    return { error: (e as Error).name === "TimeoutError" ? "treg ne répond pas" : `treg injoignable (${(e as Error).message})` };
  }
}

/** treg provider → Metricove network (the same table as the publisher's). */
const PROVIDER_NETWORK: Record<string, Network> = {
  instagram: "instagram",
  facebook: "facebook",
  linkedin: "linkedin",
  youtube: "youtube",
  google: "youtube",
  tiktok: "tiktok",
  x: "x",
  twitter: "x",
};

export type TregTeamView = {
  label: string;
  /** Where the token comes from: Réglages, or the .env (removed only there). */
  source: "app" | "env";
  /** Last 4 characters of the token. */
  hint: string;
  createdAt?: string;
  /** The .env also has this label: its token is not used while the app's is there. */
  shadowsEnv?: boolean;
  projectId?: string;
  connections: { network?: Network; provider: string; name?: string }[];
  /** How many accounts of this team Metricove has imported. */
  accounts: number;
  error?: string;
};

/** For Réglages: each team, where its token comes from, its connections in treg, its project. Never a token. */
export async function tregTeamsOverview(): Promise<TregTeamView[]> {
  const app = stored();
  const env = envHere();
  const appTokens = appTregTokens();
  const projects = projectsOf();
  const accounts = listAccounts();
  const rows: { label: string; source: "app" | "env"; token?: string; hint: string; createdAt?: string; shadowsEnv?: boolean; error?: string }[] = [
    ...app.map((t) => {
      const token = appTokens.get(t.label);
      return { label: t.label, source: "app" as const, token, hint: t.hint, createdAt: t.createdAt, shadowsEnv: env.has(t.label), ...(token ? {} : { error: "Jeton illisible : la clé de chiffrement a changé. Retirez l'équipe et ajoutez-la de nouveau." }) };
    }),
    ...[...env].filter(([label]) => !app.some((t) => t.label === label)).map(([label, token]) => ({ label, source: "env" as const, token, hint: token.slice(-4) })),
  ];
  return Promise.all(
    rows.map(async (r) => {
      const read = r.token ? await readConnections(r.token) : { error: r.error ?? "Jeton absent" };
      const projectId = projects[r.label];
      return {
        label: r.label,
        source: r.source,
        hint: r.hint,
        ...(r.createdAt ? { createdAt: r.createdAt } : {}),
        ...(r.shadowsEnv ? { shadowsEnv: true } : {}),
        ...(projectId && listProjects().some((p) => p.id === projectId) ? { projectId } : {}),
        connections: "conns" in read ? read.conns.map((c) => ({ provider: c.provider ?? "?", name: c.name, network: PROVIDER_NETWORK[c.provider ?? ""] })) : [],
        accounts: accounts.filter((a) => a.id.startsWith(`treg-${r.label}-`)).length,
        ...("error" in read ? { error: read.error } : {}),
      };
    }),
  );
}

/**
 * Adds a team from Réglages, once treg accepts its token. Returns why it was refused. The token is sealed at once and
 * kept nowhere else.
 */
export async function addTregTeam(input: { label: unknown; token: unknown }): Promise<string | undefined> {
  const label = typeof input.label === "string" ? input.label.trim().toLowerCase() : "";
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!TEAM_LABEL.test(label)) return "Nom d'équipe : 1 à 24 lettres minuscules, chiffres ou _ (par exemple perso, ig2)";
  if (taken(label)) return `Le nom « ${label} » est déjà pris : choisis-en un autre`;
  if (!TOKEN.test(token)) return "Collez le jeton donné par « treg org agent-new metricove » (sans espace)";
  const read = await readConnections(token);
  if ("error" in read) return `Jeton non vérifié : ${read.error}`;
  // Read again after the call: two tabs adding the same label at once keep only the first.
  const teams = stored();
  if (taken(label)) return `Le nom « ${label} » est déjà pris : choisis-en un autre`;
  save([...teams, { label, sealed: seal(token), hint: token.slice(-4), createdAt: new Date().toISOString() }]);
}

/** A label in use in any space, or in the .env. */
const taken = (label: string) => everySpace().some((t) => t.label === label) || envTregTokens().has(label);

/** Removes a team of the app (a team of the .env is removed in the .env). Its accounts stay, disconnected at the next sync. */
export function removeTregTeam(label: string): boolean {
  const teams = stored();
  if (!teams.some((t) => t.label === label)) return false;
  save(teams.filter((t) => t.label !== label));
  // Its Facebook choice goes with it; its project too, unless the .env still has the team.
  setSetting(`treg.facebook.${label}`, null);
  if (!envHere().has(label)) setTeamProject(label, null);
  return true;
}

/** Attaches a team's accounts to a project (null: to none). Its accounts already imported join it now. */
export function setTeamProject(label: string, projectId: string | null): string | undefined {
  const all = projectsOf();
  if (projectId === null) {
    const { [label]: _gone, ...rest } = all;
    void _gone;
    setSetting(PROJECTS, Object.keys(rest).length ? rest : null);
    return;
  }
  if (!listProjects().some((p) => p.id === projectId)) return "Projet introuvable";
  setSetting(PROJECTS, { ...all, [label]: projectId });
  applyTeamProjects();
}

/**
 * Puts each team's imported accounts in the project it is attached to (after a sync, and when a project is chosen).
 * Only adds: an account moved by hand to another project as well stays there.
 */
export function applyTeamProjects() {
  const links = projectsOf();
  if (!Object.keys(links).length) return;
  const accounts = listAccounts();
  for (const p of listProjects()) {
    const labels = Object.entries(links).filter(([, id]) => id === p.id).map(([label]) => label);
    if (!labels.length) continue;
    const add = accounts.filter((a) => labels.some((l) => a.id.startsWith(`treg-${l}-`)) && !p.accountIds.includes(a.id)).map((a) => a.id);
    if (add.length) saveProject({ ...p, accountIds: [...p.accountIds, ...add] });
  }
}

/** Are there teams in Réglages? Then Metricove publishes with treg even without PUBLISHER=treg in the .env. */
export const hasAppTregTeams = () => everySpace().length > 0;
