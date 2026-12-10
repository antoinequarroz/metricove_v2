import "server-only";
import { addMember, getSetting, listMembers, listSpaces, memberOf, removeMember, setMemberRole, setSetting, type SpaceMember } from "./db";
import { PLANS } from "@/lib/plans";
import { planOf } from "./billing";
import { appUrl, mailLayout, mailReady, mailSettings, sendMail } from "./mailer";
import { asRole, isRole, ROLE_LABELS, type Role } from "./roles";
import { MAIN_SPACE } from "./space";

/**
 * Les membres d'un espace et leurs rôles (METRI-73). Antoine les gère pour tous les espaces (Réglages → Clients),
 * l'admin d'un espace client pour le sien (Réglages → Membres).
 */

export const INVITE_DAYS = 7;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SpaceRules = { creatorsPublish: boolean };
export type Member = SpaceMember & { role: Role; state: "active" | "invited" | "expired" };
export type Invited = { member: Member; link: string; mailed: boolean; mailError?: string };

const rulesKey = (space: string) => `space-rules:${space}`;
export const spaceRules = (space: string): SpaceRules => ({ creatorsPublish: false, ...(getSetting<Partial<SpaceRules>>(rulesKey(space)) ?? {}) });

export function saveSpaceRules(space: string, b: Record<string, unknown>): SpaceRules {
  const next = { ...spaceRules(space), ...(typeof b.creatorsPublish === "boolean" ? { creatorsPublish: b.creatorsPublish } : {}) };
  setSetting(rulesKey(space), next);
  return next;
}

export function memberState(m: SpaceMember, now = Date.now()): Member["state"] {
  if (m.joinedAt || !m.inviteUntil) return "active";
  return Date.parse(m.inviteUntil) < now ? "expired" : "invited";
}

const view = (m: SpaceMember): Member => ({ ...m, role: asRole(m.role), state: memberState(m) });
export const spaceMembers = (space: string): Member[] => listMembers(space).map(view);

/**
 * Invites a person into a space with a role: they enter at their first sign-in with the Compte PostMelo, within
 * INVITE_DAYS days. `byOwner`: Antoine may move a person from another space; a client admin may not.
 */
export async function invite(space: string, b: Record<string, unknown>, by: { name: string; owner: boolean }): Promise<Invited | string> {
  if (space === MAIN_SPACE) return "Ton espace est réservé aux administrateurs du Compte PostMelo";
  const target = listSpaces().find((s) => s.id === space);
  if (!target) return "Espace introuvable";
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 200) return "Adresse e-mail invalide";
  const role: Role = b.role === undefined ? "admin" : isRole(b.role) ? b.role : ("" as Role);
  if (!role) return "Rôle inconnu";
  const known = memberOf(email);
  if (known && known.spaceId !== space && !by.owner) return "Cette personne fait déjà partie d'un autre espace";
  if (known?.spaceId === space && memberState(known) === "active") return "Cette personne est déjà membre";
  // The people of the client's plan (METRI-81); Antoine may go beyond (he decides the exceptions).
  const plan = planOf(space);
  const seats = plan ? PLANS[plan].seats : null;
  if (!by.owner && seats !== null && known?.spaceId !== space && spaceMembers(space).filter((m) => m.state !== "expired").length >= seats)
    return `La formule ${PLANS[plan!].name} compte ${seats === 1 ? "1 personne" : `${seats} personnes`} : passe à une formule plus grande dans Réglages → Abonnement pour inviter quelqu'un de plus`;
  const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 80) : undefined;
  addMember(email, space, name, role, { until: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString(), by: by.name });
  const link = `${appUrl()}/login?invitation=${encodeURIComponent(email)}`;
  const member = view(memberOf(email)!);
  if (!mailReady()) return { member, link, mailed: false };
  const { html, text } = mailLayout(
    `${by.name} t'invite sur Metricove`,
    [
      { lines: [`Tu rejoins l'espace « ${target.name} » en tant que ${ROLE_LABELS[role].toLowerCase()}.`, `Connecte-toi avec ton Compte PostMelo (${email}) dans les ${INVITE_DAYS} jours : après, l'invitation expire.`] },
    ],
    [{ label: "Rejoindre l'espace", href: link }],
    "Tu reçois ce mail parce que quelqu'un t'a invité sur Metricove. Ignore-le si tu ne connais pas cette personne.",
  );
  try {
    await sendMail(`Invitation : ${target.name} sur Metricove`, html, text, { ...mailSettings(), to: email });
    return { member, link, mailed: true };
  } catch (e) {
    return { member, link, mailed: false, mailError: (e as Error).message };
  }
}

const inSpace = (space: string, email: string) => listMembers(space).find((m) => m.email === email.trim().toLowerCase());

/** The last admin of a client space stays: without one, nobody could let anyone in again (except Antoine). */
function lastAdmin(space: string, email: string) {
  const admins = spaceMembers(space).filter((m) => m.role === "admin" && m.state !== "expired");
  return admins.length === 1 && admins[0].email === email.trim().toLowerCase();
}

export function changeRole(space: string, email: string, role: unknown, by: { owner: boolean }): Member | string {
  const m = inSpace(space, email);
  if (!m) return "Personne introuvable dans cet espace";
  if (!isRole(role)) return "Rôle inconnu";
  if (role !== "admin" && !by.owner && lastAdmin(space, m.email)) return "Il faut au moins un admin dans l'espace";
  setMemberRole(m.email, role);
  return view(memberOf(m.email)!);
}

export function dismiss(space: string, email: string, by: { owner: boolean; self?: string }): true | string {
  const m = inSpace(space, email);
  if (!m) return "Personne introuvable dans cet espace";
  if (!by.owner && lastAdmin(space, m.email)) return "Il faut au moins un admin dans l'espace";
  removeMember(m.email);
  return true;
}
