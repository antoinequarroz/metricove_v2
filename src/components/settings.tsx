"use client";

import { Check, KeyRound, LogOut, Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { NetworkBadge } from "@/lib/networks";
import { OVERAGE_CHF, type Plan, type SpaceBilling, STATUS_LABEL, yearlyChf } from "@/lib/plans";
import { applyTheme, readTheme, type Theme } from "@/lib/theme";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { AccountsSection } from "./accounts";
import { AudioSection, ModelSection } from "./audio-settings";
import { CostSection } from "./cost-settings";
import { MailSection } from "./mail-settings";
import { MembersPanel, type PanelMember, type Rules } from "./members-panel";
import { SpacesSection } from "./spaces-settings";
import { StyleProfiles } from "./style-profiles";
import { TregSection } from "./treg-settings";
import { WorkerSection } from "./worker-settings";
import { Button } from "./ui";

type Overview = {
  password: { source: "app" | "env" | "none"; changedAt?: string };
  publisher: { name: string; label: string; ready: boolean; detail?: string };
  teams: string[];
  apiToken: boolean;
  pexels?: boolean;
  pexelsFromEnv?: boolean;
  publicUrl: string | null;
};

type FacebookTeam = {
  team: string;
  choice: string;
  used?: string;
  goneChoice?: string;
  auto?: string;
  byName: boolean;
  severalPages: boolean;
  connections: { id: string; name?: string; kind: "page" | "instagram"; method?: string; page?: string; usable: boolean }[];
  error?: string;
};

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
  return body as T;
}

const dateFr = (iso: string) => new Date(iso).toLocaleString("fr-CH", { dateStyle: "long", timeStyle: "short" });

export function SettingsPage() {
  const owner = useStore((s) => s.space.owner);
  return owner ? <OwnerSettings /> : <ClientSettings />;
}

/** A client in their own space (METRI-72): their session and the look of the app; the rest is Antoine's. */
function ClientSettings() {
  const space = useStore((s) => s.space);
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.assign("/login");
  };
  return (
    <>
      <header className="flex flex-wrap items-end gap-4 border-b border-line px-6 py-5 max-md:px-4">
        <div>
          <h1 className="font-display text-[30px] leading-none">Réglages</h1>
          <p className="mt-1.5 text-[13px] text-ink-3">
            {space.role === "admin" ? "Ta session, les membres de ton espace et l'apparence." : "Ta session et l'apparence."} L&apos;IA et le serveur sont gérés par Metricove.
          </p>
        </div>
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto px-6 py-5 max-md:px-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-8">
          <Group id="compte" title="Compte">
            <Section title="Ton espace" hint="Tes projets, tes comptes, tes médias et tes posts ne sont visibles que dans cet espace.">
              <div className="flex flex-wrap items-center gap-3 p-4">
                <p className="min-w-0 flex-1 text-[14px] font-medium">
                  {space.name || space.id}
                  <span className="mt-0.5 block text-[12.5px] font-normal text-ink-3">{ROLE_TEXT[space.role]}</span>
                </p>
                <Button type="button" variant="ghost" onClick={logout}>
                  <LogOut className="size-4" />
                  Se déconnecter
                </Button>
              </div>
            </Section>
          </Group>
          {space.role === "admin" && (
            <Group id="abonnement" title="Abonnement">
              <ClientBilling />
            </Group>
          )}
          {space.role === "admin" && (
            <Group id="membres" title="Membres">
              <ClientMembers />
            </Group>
          )}
          {space.role === "admin" && (
            <Group id="reseaux" title="Réseaux">
              <TregSection api="/api/space/treg" />
              <AccountsSection delay={40} />
            </Group>
          )}
          {space.role === "admin" && (
            <Group id="ia" title="IA, clés et coûts">
              <ClientKeys />
              <ClientCosts />
            </Group>
          )}
          {space.role === "admin" && (
            <Group id="donnees" title="Données">
              <ClientData />
            </Group>
          )}
          <Group id="apparence" title="Apparence">
            <ThemeSection />
          </Group>
          <p className="flex gap-4 text-[12.5px] text-ink-3">
            <Link href="/conditions" className="hover:text-ink">
              Conditions d&apos;utilisation
            </Link>
            <Link href="/confidentialite" className="hover:text-ink">
              Confidentialité
            </Link>
          </p>
        </div>
      </div>
    </>
  );
}

/** A client's own ElevenLabs and Google keys (espaces clients); without them, Metricove's are used. */
function ClientKeys() {
  type Keys = { own: Record<"elevenlabs" | "google", boolean>; metricove: Record<"elevenlabs" | "google", boolean> };
  const [keys, setKeys] = useState<Keys | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  useEffect(() => {
    fetch("/api/space/keys")
      .then((r) => r.json())
      .then(setKeys)
      .catch(() => {});
  }, []);
  const save = async (provider: "elevenlabs" | "google", key: string) => {
    setBusy(provider);
    try {
      const r = await fetch("/api/space/keys", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, key }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? `Erreur ${r.status}`);
      setKeys(b);
      setDraft((d) => ({ ...d, [provider]: "" }));
      toast.success(key ? "Clé enregistrée" : "Clé retirée");
    } catch (e) {
      toast.error("Pas enregistrée", { description: (e as Error).message });
    } finally {
      setBusy("");
    }
  };
  const rows = [
    { id: "elevenlabs" as const, name: "ElevenLabs", what: "voix off et musique" },
    { id: "google" as const, name: "Google", what: "voix, musique et lecture d'images" },
  ];
  return (
    <Section title="Tes clés" hint="Metricove fournit l'IA qui écrit et monte. Pour la voix et la musique, tu peux brancher ton propre compte : il passe avant celui de Metricove.">
      <div className="flex flex-col divide-y divide-line">
        {rows.map((r) => (
          <form
            key={r.id}
            className="flex flex-wrap items-center gap-2 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (draft[r.id]?.trim()) void save(r.id, draft[r.id].trim());
            }}
          >
            <p className="min-w-0 flex-1 basis-56 text-[13.5px]">
              <span className="font-medium">{r.name}</span> <span className="text-ink-3">· {r.what}</span>
              <span className="block text-[12.5px] text-ink-3">
                {!keys ? "Lecture…" : keys.own[r.id] ? "Ta clé est utilisée." : keys.metricove[r.id] ? "Tu utilises celle de Metricove." : "Pas de clé : cette fonction est coupée."}
              </span>
            </p>
            {keys?.own[r.id] ? (
              <Button type="button" size="sm" variant="ghost" disabled={busy === r.id} onClick={() => void save(r.id, "")}>
                Retirer ma clé
              </Button>
            ) : (
              <>
                <input
                  type="password"
                  autoComplete="off"
                  className={cn(inputClass, "h-9 max-w-xs flex-1 text-[13.5px]")}
                  placeholder={`Clé ${r.name}`}
                  value={draft[r.id] ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, [r.id]: e.target.value }))}
                  aria-label={`Clé ${r.name}`}
                />
                <Button type="submit" size="sm" disabled={!draft[r.id]?.trim() || busy === r.id}>
                  Enregistrer
                </Button>
              </>
            )}
          </form>
        ))}
      </div>
    </Section>
  );
}

/** What the space spent this month on generations, against the budget Metricove gave it. */
function ClientCosts() {
  const [spend, setSpend] = useState<{ chf: number; budget?: number } | null>(null);
  useEffect(() => {
    fetch("/api/space/costs")
      .then((r) => r.json())
      .then(setSpend)
      .catch(() => {});
  }, []);
  const chf = (n: number) => `${n.toFixed(2).replace(".", ",")} CHF`;
  const ratio = spend?.budget ? Math.min(1, spend.chf / spend.budget) : 0;
  return (
    <Section title="Coûts du mois" hint="Ce que les textes, les plans et les montages de ton espace ont coûté ce mois. Les publications ne comptent pas.">
      <div className="flex flex-col gap-2 p-4">
        {!spend ? (
          <p className="text-[13px] text-ink-3">Lecture…</p>
        ) : (
          <>
            <p className="text-[14px]">
              <span className="font-display text-[24px]">{chf(spend.chf)}</span>
              {spend.budget ? <span className="text-ink-3"> sur {chf(spend.budget)}</span> : <span className="text-ink-3"> · pas de budget fixé</span>}
            </p>
            {spend.budget ? (
              <div className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
                <div className={cn("h-full rounded-full", ratio >= 1 ? "bg-danger" : ratio > 0.8 ? "bg-warn" : "bg-accent")} style={{ width: `${ratio * 100}%` }} />
              </div>
            ) : null}
            {spend.budget && ratio >= 1 ? <p className="text-[12.5px] text-danger">Budget atteint : les publications continuent, les nouvelles générations reprennent le mois prochain.</p> : null}
          </>
        )}
      </div>
    </Section>
  );
}

/** La formule de l'espace client et son paiement par Stripe (METRI-81). */
function ClientBilling() {
  const [data, setData] = useState<{ billing: SpaceBilling; plans: Plan[] } | null>(null);
  const [yearly, setYearly] = useState(false);
  const [busy, setBusy] = useState("");
  const [extraMax, setExtraMax] = useState("");
  useEffect(() => {
    fetch("/api/space/billing")
      .then((r) => r.json())
      .then((b) => {
        setData(b);
        if (b.billing?.yearly) setYearly(true);
        if (b.billing?.overage) setExtraMax(String(b.billing.overage.max));
      })
      .catch(() => {});
    const url = new URL(window.location.href);
    if (url.searchParams.get("paiement") === "ok") {
      toast.success("Paiement reçu", { description: "Ta formule s'active dans quelques secondes." });
      url.searchParams.delete("paiement");
      window.history.replaceState(null, "", url.toString());
    }
  }, []);
  const go = async (what: string, body: Record<string, unknown>) => {
    setBusy(what);
    try {
      const r = await fetch("/api/space/billing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? `Erreur ${r.status}`);
      if (b.url) return window.location.assign(b.url);
      setData((d) => (d ? { ...d, billing: b.billing } : d));
      toast.success("Formule changée", { description: "La différence est calculée au prorata sur ta prochaine facture." });
    } catch (e) {
      toast.error("Pas fait", { description: (e as Error).message });
    } finally {
      setBusy("");
    }
  };
  const overage = async (body: { on?: boolean; max?: number }) => {
    setBusy("overage");
    try {
      const r = await fetch("/api/space/billing", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? `Erreur ${r.status}`);
      setData((d) => (d ? { ...d, billing: b.billing } : d));
      setExtraMax(String(b.billing.overage.max));
      toast.success(body.on === false ? "Vidéos en plus coupées" : "Enregistré");
    } catch (e) {
      toast.error("Pas enregistré", { description: (e as Error).message });
    } finally {
      setBusy("");
    }
  };
  if (!data?.billing) return <Section title="Ta formule"><p className="p-4 text-[13px] text-ink-3">Lecture…</p></Section>;
  const { billing, plans } = data;
  const current = plans.find((p) => p.id === billing.plan);
  const units = (n: number) => n.toLocaleString("fr-CH", { maximumFractionDigits: 1 });
  const ratio = billing.quota ? Math.min(1, billing.used / billing.quota) : 0;
  const paying = !!billing.plan && !billing.byOwner && billing.status !== "canceled";
  return (
    <>
      <Section title="Ta formule" hint="Un reel compte pour une vidéo, une face cam pour une demi. Les carrousels, les textes et les publications ne comptent pas.">
        <div className="flex flex-col gap-2 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-[14px]">
              {current ? (
                <>
                  <span className="font-display text-[22px]">{current.name}</span>
                  <span className="text-ink-3">
                    {" "}
                    · {STATUS_LABEL[billing.status ?? "active"]}
                    {billing.periodEnd && billing.status !== "canceled" ? ` · renouvelée le ${new Date(billing.periodEnd).toLocaleDateString("fr-CH")}` : ""}
                  </span>
                </>
              ) : (
                <span className="text-ink-2">Pas encore de formule.</span>
              )}
            </p>
            {billing.portal && (
              <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={() => go("portal", { portal: true })}>
                Factures et carte
              </Button>
            )}
          </div>
          <p className="flex flex-wrap gap-x-4 text-[13px] text-ink-2">
            <span>
              Vidéos ce mois : <span className="font-medium tabular-nums">{units(billing.used)}</span>
              {billing.quota ? ` sur ${billing.quota}` : ""}
              {billing.overage.used ? `, dont ${units(billing.overage.used)} en plus` : ""}
            </span>
            {billing.brandsMax ? (
              <span>
                Marques : <span className="font-medium tabular-nums">{billing.brands}</span> sur {billing.brandsMax}
              </span>
            ) : null}
          </p>
          {billing.quota ? (
            <div className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
              <div className={cn("h-full rounded-full", ratio >= 1 ? "bg-danger" : ratio > 0.8 ? "bg-warn" : "bg-accent")} style={{ width: `${ratio * 100}%` }} />
            </div>
          ) : null}
          {billing.overage.possible && (
            <div className="mt-2 flex flex-col gap-2 border-t border-line pt-3">
              <label className="flex items-start gap-2.5 text-[13.5px]">
                <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={billing.overage.on} disabled={busy === "overage"} onChange={(e) => overage({ on: e.target.checked })} />
                <span>
                  Continuer au-delà du quota
                  <span className="block text-[12.5px] text-ink-3">
                    {OVERAGE_CHF} CHF le reel, {OVERAGE_CHF / 2} CHF la face cam, ajoutés à ta prochaine facture. Sinon, les nouvelles vidéos attendent le mois suivant.
                  </span>
                </span>
              </label>
              {billing.overage.on && (
                <form
                  className="flex flex-wrap items-center gap-2 pl-6.5 text-[13px] text-ink-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void overage({ max: Number(extraMax) });
                  }}
                >
                  Au plus
                  <input inputMode="numeric" className="h-8 w-16 rounded-lg border border-line-strong bg-surface px-2 text-center tabular-nums outline-none focus:border-accent/60" value={extraMax} onChange={(e) => setExtraMax(e.target.value)} aria-label="Vidéos en plus par mois, au plus" />
                  vidéos en plus par mois, soit {Number(extraMax) > 0 ? Number(extraMax) * OVERAGE_CHF : 0} CHF au maximum.
                  <Button type="submit" size="sm" variant="ghost" disabled={busy === "overage" || extraMax === String(billing.overage.max)}>
                    Enregistrer
                  </Button>
                </form>
              )}
            </div>
          )}
          {billing.status === "past_due" && <p className="text-[12.5px] text-danger">Le dernier paiement n&apos;est pas passé : mets ta carte à jour avec « Factures et carte ».</p>}
        </div>
      </Section>
      <Section
        title="Formules"
        delay={40}
        hint={billing.stripe ? "Paiement par carte avec Stripe. Tu changes ou résilies quand tu veux." : "Le paiement en ligne n'est pas encore ouvert : écris à Metricove pour choisir une formule."}
      >
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center gap-1 self-start rounded-lg border border-line p-0.5 text-[13px]" role="group" aria-label="Période de paiement">
            {[false, true].map((y) => (
              <button
                key={String(y)}
                type="button"
                aria-pressed={yearly === y}
                onClick={() => setYearly(y)}
                className={cn("rounded-md px-3 py-1 transition-colors", yearly === y ? "bg-ink text-surface" : "text-ink-3 hover:text-ink")}
              >
                {y ? "À l'année · 2 mois offerts" : "Au mois"}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
            {plans.map((p) => {
              const mine = p.id === billing.plan && billing.status !== "canceled" && (!paying || !!billing.yearly === yearly);
              return (
                <div key={p.id} className={cn("flex flex-col gap-2 rounded-xl border p-3.5", mine ? "border-accent/60 bg-accent/[0.05]" : "border-line")}>
                  <p className="text-[14px] font-medium">{p.name}</p>
                  <p>
                    <span className="font-display text-[24px] tabular-nums">{yearly ? yearlyChf(p) : p.chf} CHF</span>
                    <span className="text-[12.5px] text-ink-3"> / {yearly ? "an" : "mois"}</span>
                  </p>
                  <ul className="flex flex-col gap-1 text-[12.5px] text-ink-2">
                    <li>{p.videos} vidéos par mois</li>
                    <li>{p.brands === 1 ? "1 marque" : `Jusqu'à ${p.brands} marques`}</li>
                    <li>{p.seats === null ? "Personnes illimitées" : p.seats === 1 ? "1 personne" : `${p.seats} personnes`}</li>
                  </ul>
                  <p className="flex-1 text-[12px] text-ink-3">{p.pitch}</p>
                  <Button type="button" size="sm" variant={mine ? "ghost" : "primary"} disabled={mine || !billing.stripe || !!busy} onClick={() => go(p.id, { plan: p.id, yearly })}>
                    {busy === p.id ? "Un instant…" : mine ? "Ta formule" : paying ? "Passer à celle-ci" : "Choisir"}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      </Section>
    </>
  );
}

/** Tout récupérer, ou demander la suppression de l'espace (METRI-80, nLPD / RGPD). */
function ClientData() {
  const [asked, setAsked] = useState<string | null | undefined>(undefined);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch("/api/space/deletion")
      .then((r) => r.json())
      .then((b) => setAsked(b.request?.at ?? null))
      .catch(() => setAsked(null));
  }, []);
  const change = async (method: "POST" | "DELETE") => {
    setBusy(true);
    try {
      const r = await fetch("/api/space/deletion", { method });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? `Erreur ${r.status}`);
      setAsked(b.request?.at ?? null);
      setConfirming(false);
      toast.success(method === "POST" ? "Suppression demandée" : "Demande annulée", { description: method === "POST" ? "Tout sera effacé dans les 30 jours." : undefined });
    } catch (e) {
      toast.error("Pas fait", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Section title="Tout récupérer" hint="Un fichier avec tes projets, comptes, posts, plans et styles, et un lien pour chaque média (valable 7 jours).">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <p className="min-w-0 flex-1 text-[13.5px] text-ink-2">Tes contenus t&apos;appartiennent, y compris ceux que l&apos;IA a faits pour toi.</p>
          <a href="/api/space/export" download className="press inline-flex h-9 items-center rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-medium shadow-card hover:bg-ink/[0.03]">
            Télécharger mes données
          </a>
        </div>
      </Section>
      <Section title="Supprimer l'espace" hint="Tout est effacé, médias compris, dans les 30 jours. Exporte d'abord ce que tu veux garder.">
        <div className="flex flex-col gap-3 p-4">
          {asked ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-[13.5px]">
                Suppression demandée le {new Date(asked).toLocaleDateString("fr-CH", { day: "numeric", month: "long" })}. Tu peux encore annuler.
              </p>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void change("DELETE")}>
                Annuler la demande
              </Button>
            </div>
          ) : confirming ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/25 bg-danger/[0.06] px-3 py-2 text-[13px]">
              <p className="min-w-0 flex-1">Supprimer l&apos;espace et tout ce qu&apos;il contient ? Ses membres perdront leur accès.</p>
              <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                Garder
              </Button>
              <Button type="button" size="sm" className="!bg-danger !text-white" disabled={busy} onClick={() => void change("POST")}>
                Demander la suppression
              </Button>
            </div>
          ) : (
            <div>
              <Button type="button" variant="ghost" disabled={asked === undefined} onClick={() => setConfirming(true)}>
                Demander la suppression
              </Button>
            </div>
          )}
        </div>
      </Section>
    </>
  );
}

const ROLE_TEXT = {
  admin: "Admin : tu gères tout l'espace, ses réseaux et ses membres.",
  createur: "Créateur : tu prépares les posts et lances les montages.",
  valide: "Valide seulement : tu valides, commentes et lis.",
} as const;

/** A client admin's people (METRI-73): invitations, roles, and whether creators publish without a validation. */
function ClientMembers() {
  const [data, setData] = useState<{ members: PanelMember[]; rules: Rules; self?: string } | null>(null);
  const [failed, setFailed] = useState("");
  const load = () =>
    fetch("/api/space/members")
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(b.error ?? `Erreur ${r.status}`);
        setData(b);
      })
      .catch((e: Error) => setFailed(e.message));
  useEffect(() => {
    void load();
  }, []);
  return (
    <Section title="Qui entre dans ton espace" hint="Invite une personne avec son adresse : elle entre avec son Compte PostMelo. Son rôle décide ce qu'elle peut faire.">
      <div className="p-4">
        {!data ? (
          <p className="text-[13px] text-ink-3">{failed ? `Illisible : ${failed}` : "Lecture…"}</p>
        ) : (
          <MembersPanel
            label="Membres de ton espace"
            api="/api/space/members"
            members={data.members}
            rules={data.rules}
            self={data.self}
            saveRules={async (r) => {
              const res = await fetch("/api/space/members/rules", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(r) });
              if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Erreur ${res.status}`);
            }}
            onChanged={load}
          />
        )}
      </div>
    </Section>
  );
}

function OwnerSettings() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [failed, setFailed] = useState("");

  const load = () => {
    setFailed("");
    return fetch("/api/settings")
      .then((r) => json<Overview>(r))
      .then(setOverview)
      .catch((e: Error) => setFailed(e.message));
  };

  useEffect(() => {
    load();
  }, []);
  // A link to a section (#comptes, #alertes…): the sections above it fill in after the page opens, so scroll again once they have.
  useEffect(() => {
    if (!overview) return;
    const id = window.location.hash.slice(1);
    const el = id ? document.getElementById(id) : null;
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
  }, [overview]);

  return (
    <>
      <header className="flex flex-wrap items-end gap-4 border-b border-line px-6 py-5 max-md:px-4">
        <div>
          <h1 className="font-display text-[30px] leading-none">Réglages</h1>
          <p className="mt-1.5 text-[13px] text-ink-3">Ton accès, l&apos;apparence, les comptes, les clients, l&apos;IA, les alertes et le serveur.</p>
        </div>
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto px-6 py-5 max-md:px-4" id="reglages-scroll">
        <div className="mx-auto grid max-w-5xl gap-8 lg:grid-cols-[180px_minmax(0,1fr)]">
          <SettingsIndex />
          <div className="flex min-w-0 flex-col gap-8">
            {!overview && failed && (
              <div className="flex items-center gap-3 rounded-xl border border-line bg-surface-2/60 px-4 py-3 text-[13px]">
                <span className="size-2 shrink-0 rounded-full bg-warn" />
                <p className="min-w-0 flex-1">Réglages illisibles : {failed}</p>
                <Button size="sm" onClick={load}>
                  Réessayer
                </Button>
              </div>
            )}
            <Group id="compte" title="Compte">
              {overview ? <PasswordSection overview={overview} onChanged={load} /> : <p className="text-[13px] text-ink-3">Lecture…</p>}
            </Group>
            <Group id="apparence" title="Apparence">
              <ThemeSection />
            </Group>
            <Group id="connexions" title="Comptes et connexions">
              <AccountsSection delay={40} />
              {overview && overview.publisher.name !== "postiz" && <TregSection delay={45} />}
              {overview?.publisher.name === "treg" && <FacebookSection />}
            </Group>
            <Group id="clients" title="Clients">
              <SpacesSection delay={40} />
            </Group>
            <Group id="ia" title="IA et vidéos">
              <ModelSection delay={40} />
              <AudioSection delay={50} />
              {overview && <PexelsSection on={!!overview.pexels} fromEnv={!!overview.pexelsFromEnv} onChanged={load} />}
              <WorkerSection delay={60} />
              <div id="styles" className="scroll-mt-4">
                <Section title="Styles" hint="Les styles (charte, ton de Claude, motion des reels, musique) se règlent maintenant dans chaque projet.">
                  <StyleProfiles />
                </Section>
              </div>
            </Group>
            <Group id="notifications" title="Alertes et coûts">
              <MailSection delay={40} />
              <CostSection delay={50} />
            </Group>
            <Group id="serveur" title="Serveur">
              <InfoSection overview={overview} />
            </Group>
          </div>
        </div>
      </div>
    </>
  );
}

const GROUPS = [
  { id: "compte", label: "Compte" },
  { id: "apparence", label: "Apparence" },
  { id: "connexions", label: "Comptes et connexions" },
  { id: "clients", label: "Clients" },
  { id: "ia", label: "IA et vidéos" },
  { id: "notifications", label: "Alertes et coûts" },
  { id: "serveur", label: "Serveur" },
];

/** One group of settings, under a small title the index points to. */
function Group({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <div id={id} className="flex scroll-mt-4 flex-col gap-6">
      <h2 className="border-b border-line pb-2 text-[11.5px] font-semibold tracking-[0.06em] text-ink-3 uppercase">{title}</h2>
      {children}
    </div>
  );
}

/** The list of groups on the left, the one being read highlighted. Hidden on narrow screens. */
function SettingsIndex() {
  const [current, setCurrent] = useState("compte");
  useEffect(() => {
    const root = document.getElementById("reglages-scroll");
    if (!root) return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const first = GROUPS.find((g) => seen.get(g.id));
        if (first) setCurrent(first.id);
      },
      { root, rootMargin: "0px 0px -60% 0px" },
    );
    for (const g of GROUPS) {
      const el = document.getElementById(g.id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, []);
  return (
    <nav aria-label="Sections des réglages" className="max-lg:hidden">
      <ul className="sticky top-0 flex flex-col gap-0.5">
        {GROUPS.map((g) => (
          <li key={g.id}>
            <a
              href={`#${g.id}`}
              aria-current={current === g.id ? "true" : undefined}
              className={cn(
                "block rounded-lg px-2.5 py-1.5 text-[13px] transition-colors duration-150",
                current === g.id ? "bg-surface font-medium text-ink shadow-card" : "text-ink-3 hover:text-ink",
              )}
            >
              {g.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const THEMES: { key: Theme; label: string; hint: string; Icon: typeof Sun }[] = [
  { key: "light", label: "Clair", hint: "Toujours clair", Icon: Sun },
  { key: "dark", label: "Sombre", hint: "Toujours sombre", Icon: Moon },
  { key: "auto", label: "Auto", hint: "Comme ton ordinateur", Icon: Monitor },
];

/** Réglages → Apparence: light, dark or the system's, remembered in this browser. */
function ThemeSection() {
  const [theme, setTheme] = useState<Theme>("auto");
  useEffect(() => setTheme(readTheme()), []);
  const pick = (t: Theme) => {
    applyTheme(t);
    setTheme(t);
  };
  return (
    <Section title="Thème" hint="Le choix est gardé sur cet appareil.">
      <div role="radiogroup" aria-label="Thème" className="grid grid-cols-3 gap-2 p-3">
        {THEMES.map(({ key, label, hint, Icon }) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={theme === key}
            onClick={() => pick(key)}
            className={cn(
              "press flex flex-col items-center gap-1.5 rounded-lg border px-3 py-3 text-center transition-colors duration-150",
              theme === key ? "border-accent bg-accent-soft" : "border-line-strong hover:bg-surface-2",
            )}
          >
            <Icon className={cn("size-5", theme === key ? "text-accent-text" : "text-ink-3")} />
            <span className="text-[13.5px] font-medium">{label}</span>
            <span className="text-[11.5px] text-ink-3 max-sm:hidden">{hint}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}

function Section({ title, hint, children, delay = 0 }: { title: string; hint?: React.ReactNode; children: React.ReactNode; delay?: number }) {
  return (
    <section className="rise" style={{ animationDelay: `${delay}ms` }}>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {hint && <p className="mt-1.5 text-[13px] text-ink-3">{hint}</p>}
      <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface shadow-card">{children}</div>
    </section>
  );
}

const inputClass =
  "h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-[14px] outline-none focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]";

function PasswordSection({ overview, onChanged }: { overview: Overview; onChanged: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const source = overview.password.source;
  const needsCurrent = source !== "none";
  const mismatch = confirm.length > 0 && next !== confirm;
  const tooShort = next.length > 0 && next.length < 10;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mismatch || tooShort) return;
    setBusy(true);
    try {
      await json(await fetch("/api/settings/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current, next }) }));
      toast.success("Mot de passe changé", { description: "Cet appareil reste connecté. Les autres devront se reconnecter." });
      setCurrent("");
      setNext("");
      setConfirm("");
      onChanged();
    } catch (err) {
      toast.error("Mot de passe inchangé", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  };

  return (
    <Section
      title="Mot de passe"
      hint={
        source === "app"
          ? overview.password.changedAt
            ? `Changé dans Metricove le ${dateFr(overview.password.changedAt)}.`
            : "Changé dans Metricove."
          : source === "env"
            ? "Celui du fichier .env du serveur (APP_PASSWORD). Une fois changé ici, c'est le nouveau qui compte."
            : "Aucun mot de passe : tout le monde peut ouvrir Metricove. Choisissez-en un."
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-3 p-4">
        {needsCurrent && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-medium text-ink-2">Mot de passe actuel</span>
            <input type="password" autoComplete="current-password" maxLength={200} value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
          </label>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-medium text-ink-2">Nouveau mot de passe</span>
            <input type="password" autoComplete="new-password" maxLength={200} value={next} onChange={(e) => setNext(e.target.value)} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-medium text-ink-2">Confirmer</span>
            <input type="password" autoComplete="new-password" maxLength={200} value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
          </label>
        </div>
        <p className={cn("text-[12.5px]", mismatch || tooShort ? "text-danger" : "text-ink-3")}>
          {mismatch ? "Les deux mots de passe ne sont pas pareils." : tooShort ? "Au moins 10 caractères." : "Au moins 10 caractères. Les autres appareils seront déconnectés."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={busy || !next || mismatch || tooShort || next !== confirm || (needsCurrent && !current)}>
            <KeyRound className="size-4" />
            {busy ? "Changement…" : "Changer le mot de passe"}
          </Button>
          {source !== "none" && (
            <Button type="button" variant="ghost" onClick={logout} className="ml-auto">
              <LogOut className="size-4" />
              Se déconnecter
            </Button>
          )}
        </div>
      </form>
    </Section>
  );
}

function PexelsSection({ on, fromEnv, onChanged }: { on: boolean; fromEnv: boolean; onChanged: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    setBusy(true);
    try {
      const r = await json<{ pexels: boolean; pexelsFromEnv: boolean }>(await fetch("/api/settings/pexels", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: value }) }));
      toast.success(value ? "Clé Pexels enregistrée" : r.pexelsFromEnv ? "Clé retirée de Metricove, celle du .env du serveur (PEXELS_KEY) reste active" : "Clé Pexels retirée");
      setKey("");
      onChanged();
    } catch (err) {
      toast.error("Clé Pexels inchangée", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title="B-roll Pexels"
      hint={
        <>
          Pour chercher des plans d&apos;illustration gratuits depuis la timeline. Clé gratuite sur{" "}
          <a href="https://www.pexels.com/api/" target="_blank" rel="noreferrer" className="underline underline-offset-2">
            pexels.com/api
          </a>
          . {fromEnv ? "La clé vient du fichier .env du serveur (PEXELS_KEY) ; une clé enregistrée ici passe avant." : on ? "Une clé est enregistrée." : "Aucune clé pour l'instant."}
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) save(key.trim());
        }}
        className="flex flex-wrap items-center gap-2 p-4"
      >
        <input type="password" autoComplete="off" maxLength={200} value={key} onChange={(e) => setKey(e.target.value)} placeholder={on ? "Nouvelle clé pour remplacer l'actuelle" : "Colle ta clé Pexels"} aria-label="Clé Pexels" className={cn(inputClass, "min-w-0 flex-1")} />
        <Button variant="primary" disabled={busy || !key.trim()}>
          <Check className="size-4" /> Enregistrer
        </Button>
        {on && !fromEnv && (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => save("")}>
            Retirer
          </Button>
        )}
      </form>
    </Section>
  );
}

function FacebookSection() {
  const [teams, setTeams] = useState<FacebookTeam[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setTeams((await json<{ teams: FacebookTeam[] }>(await fetch("/api/settings/facebook"))).teams);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const choose = async (team: string, choice: string) => {
    // Nothing to do while a choice is being saved, or when it is already the one in place.
    if (saving || teams?.find((t) => t.team === team)?.choice === choice) return;
    setSaving(team);
    try {
      const body = await json<{ teams: FacebookTeam[] }>(
        await fetch("/api/settings/facebook", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ team, choice }) }),
      );
      setTeams(body.teams);
      toast.success("Connexion Facebook enregistrée", { description: "Cliquez sur « Synchroniser » dans Comptes pour mettre la Page à jour." });
    } catch (e) {
      toast.error("Choix non enregistré", { description: (e as Error).message });
    } finally {
      setSaving(null);
    }
  };

  const withFacebook = teams?.filter((t) => t.connections.length || t.error) ?? [];

  return (
    <Section
      delay={50}
      title="Connexion Facebook"
      hint="Quand une équipe treg a plusieurs connexions Facebook, Metricove prend seul la bonne : une Page choisie, la plus récente d'abord. Vous pouvez en imposer une."
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className={cn("min-w-0 text-[12.5px]", error && !loading ? "text-danger" : "text-ink-3")}>
          {loading
            ? "Lecture des connexions treg…"
            : error
              ? `Connexions illisibles : ${error}`
              : teams
                ? `${withFacebook.length} équipe${withFacebook.length > 1 ? "s" : ""} avec Facebook`
                : "Lecture des connexions treg…"}
        </span>
        <Button size="sm" variant="ghost" onClick={load} disabled={loading}>
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          Relire
        </Button>
      </div>
      {teams && !withFacebook.length && <p className="px-4 py-4 text-[13px] text-ink-3">Aucune équipe treg n&apos;a de connexion Facebook.</p>}
      {withFacebook.map((t, i) => (
        <div key={t.team} className={cn("px-4 py-3.5", i && "border-t border-line")}>
          <div className="flex items-center gap-2">
            <NetworkBadge network="facebook" />
            <span className="text-[13.5px] font-medium">Équipe {t.team}</span>
            {t.byName && (
              <span className="rounded bg-surface-2 px-1.5 py-px text-[11px] text-ink-3" title="treg voit deux connexions sur Facebook : Metricove appelle la Page par le nom de son outil, sans erreur.">
                appel par nom d&apos;outil
              </span>
            )}
          </div>
          {t.error ? (
            <p className="mt-2 text-[12.5px] text-danger">{t.error}</p>
          ) : (
            <div className="mt-2.5 flex flex-col gap-1" role="group" aria-label={`Connexion Facebook de l'équipe ${t.team}`}>
              {t.goneChoice && (
                <p className="mb-1 rounded-lg bg-surface-2 px-2.5 py-2 text-[12.5px] text-ink-2">
                  La connexion n° {t.goneChoice} que vous aviez imposée n&apos;existe plus, ou n&apos;a plus de Page. Metricove est revenu en automatique.
                </p>
              )}
              {t.severalPages && (
                <p className="mb-1 rounded-lg bg-surface-2 px-2.5 py-2 text-[12.5px] text-ink-2">
                  Cette équipe a plusieurs connexions avec une Page. Votre choix décide de la Page que Metricove affiche et vise, mais c&apos;est treg qui décide quelle connexion répond. Pour être sûr du résultat, gardez une seule Page par équipe treg.
                </p>
              )}
              <Choice
                label="Automatique"
                detail={t.auto ? (t.choice === "auto" ? `utilise la connexion n° ${t.auto}` : `prendrait la connexion n° ${t.auto}`) : "aucune connexion avec une Page"}
                selected={t.choice === "auto"}
                disabled={saving === t.team}
                onSelect={() => choose(t.team, "auto")}
              />
              {t.connections.map((c) =>
                c.usable ? (
                  <Choice
                    key={c.id}
                    label={`${c.name || "Page Facebook"} · n° ${c.id}`}
                    detail={`Page ${c.page}${t.used === c.id ? " · utilisée" : ""}`}
                    selected={t.choice === c.id}
                    disabled={saving === t.team}
                    onSelect={() => choose(t.team, c.id)}
                  />
                ) : (
                  <div key={c.id} className="flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] text-ink-3">
                    <span className="size-4 shrink-0" />
                    <span className="min-w-0">
                      {c.kind === "instagram" ? "Instagram via la Page" : c.name || "Connexion Facebook"} · n° {c.id}
                      <span className="ml-1.5 max-sm:ml-0 max-sm:block">{c.kind === "instagram" ? "(sert à Instagram, pas choisissable)" : "(aucune Page choisie : vide, à supprimer dans treg)"}</span>
                    </span>
                  </div>
                ),
              )}
            </div>
          )}
        </div>
      ))}
    </Section>
  );
}

function Choice({ label, detail, selected, disabled, onSelect }: { label: string; detail: string; selected: boolean; disabled?: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onSelect()}
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent/50 aria-disabled:opacity-60",
        selected ? "bg-accent-soft" : "hover:bg-ink/[0.04]",
      )}
    >
      <span className={cn("grid size-4 shrink-0 place-items-center rounded-full border transition-colors duration-150", selected ? "border-accent bg-accent text-accent-ink" : "border-line-strong")}>
        {selected && <Check className="size-2.5" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium">{label}</span>
        <span className="block truncate text-[12px] text-ink-3">{detail}</span>
      </span>
    </button>
  );
}

function InfoSection({ overview }: { overview: Overview | null }) {
  if (!overview) return null;
  const rows: [string, React.ReactNode, boolean][] = [
    ["Publication", overview.publisher.name === "demo" ? "Mode démo" : `${overview.publisher.label}${overview.publisher.detail ? ` · ${overview.publisher.detail}` : ""}`, overview.publisher.ready && overview.publisher.name !== "demo"],
    ...(overview.publisher.name === "treg" ? [["Équipes treg", overview.teams.length ? overview.teams.join(", ") : "Aucune", overview.teams.length > 0] as [string, React.ReactNode, boolean]] : []),
    ["Adresse publique", overview.publicUrl ?? "Non définie (PUBLIC_URL)", !!overview.publicUrl],
    ["Jeton pour les scripts", overview.apiToken ? "Défini (Hermes, Claude Code, Mac)" : "Non défini (API_TOKEN)", overview.apiToken],
  ];
  return (
    <Section
      delay={100}
      title="Serveur"
      hint={
        <>
          Lu dans le fichier .env du serveur. Les comptes se gèrent plus haut, dans <Link href="#comptes" className="font-medium text-accent-text">Comptes et connexions</Link>.
        </>
      }
    >
      {rows.map(([label, value, ok], i) => (
        <div key={label} className={cn("flex items-center gap-3 px-4 py-2.5 text-[13px]", i && "border-t border-line")}>
          <span className={cn("size-1.5 shrink-0 rounded-full", ok ? "bg-ok" : "bg-warn")} />
          <span className="w-44 shrink-0 font-medium max-sm:w-32">{label}</span>
          <span className="min-w-0 break-words text-ink-3">{value}</span>
        </div>
      ))}
    </Section>
  );
}
