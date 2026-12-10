/**
 * Les formules d'abonnement d'un espace client (METRI-81, étude du 10.12 validée par Antoine) : le prix par mois en
 * francs, les vidéos incluses, les marques et les personnes. Une face cam compte pour un demi-reel, un carrousel ne
 * compte pas. Payer à l'année = 10 mois.
 */
export const PLAN_IDS = ["publier", "creer", "studio"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export type Plan = { id: PlanId; name: string; chf: number; videos: number; brands: number; seats: number | null; pitch: string };

export const PLANS: Record<PlanId, Plan> = {
  publier: { id: "publier", name: "Publier", chf: 29, videos: 4, brands: 1, seats: 1, pitch: "Le calendrier, la publication sur 6 réseaux et quelques reels par mois." },
  creer: { id: "creer", name: "Créer", chf: 79, videos: 20, brands: 1, seats: 3, pitch: "Un reel tous les jours ouvrables, avec validation par l'équipe." },
  studio: { id: "studio", name: "Studio", chf: 199, videos: 60, brands: 5, seats: null, pitch: "Plusieurs marques, une équipe complète et ses rôles." },
};

/** Payer à l'année : 2 mois offerts. */
export const yearlyChf = (p: Plan) => p.chf * 10;

export const isPlanId = (v: unknown): v is PlanId => typeof v === "string" && (PLAN_IDS as readonly string[]).includes(v);

/** Ce qu'une tâche compte dans le quota du mois : un reel 1, une face cam ½, le reste (textes, carrousels, couvertures) rien. */
export function videoUnits(kind: string): number {
  if (kind === "motion") return 1;
  if (kind === "montage") return 0.5;
  return 0;
}

/** Au-delà du quota, si le client l'a permis : 2 CHF par reel, 1 CHF par face cam, sur sa prochaine facture Stripe. */
export const OVERAGE_CHF = 2;
/** Plafond par défaut des vidéos en plus par mois, et le plus haut permis. */
export const OVERAGE_DEFAULT_MAX = 10;
export const OVERAGE_MAX = 200;

export type PlanStatus = "active" | "past_due" | "canceled" | "offert";

/** L'abonnement d'un espace tel que la page le voit (jamais les identifiants Stripe). */
export type SpaceBilling = {
  plan?: PlanId;
  status?: PlanStatus;
  yearly?: boolean;
  /** Fin de la période payée (ISO). */
  periodEnd?: string;
  /** Posé par Antoine (offert ou réglé à part), pas par Stripe. */
  byOwner?: boolean;
  /** Le client peut ouvrir le portail Stripe (factures, carte, résiliation). */
  portal: boolean;
  used: number;
  quota?: number;
  /** Stripe est configuré sur ce serveur. */
  stripe: boolean;
  /** Projets (marques) de l'espace, et combien la formule en permet. */
  brands: number;
  brandsMax?: number;
  /** Les vidéos en plus du quota (abonnement payé par Stripe seulement). */
  overage: { on: boolean; max: number; used: number; possible: boolean };
};

export const STATUS_LABEL: Record<PlanStatus, string> = { active: "Actif", past_due: "Paiement en retard", canceled: "Résilié", offert: "Offert" };
