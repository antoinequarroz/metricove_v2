import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import Link from "next/link";
import { NetworkBadge } from "@/lib/networks";
import { cn, compact } from "@/lib/utils";
import type { WeeklyReport } from "@/server/weekly-report";

const show = (n: number | undefined) => (n === undefined ? "–" : compact(n));
const navClass =
  "inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-medium transition-colors duration-150 hover:bg-surface-2 aria-disabled:pointer-events-none aria-disabled:opacity-40";

/** Change against the week before, in percent. */
function Change({ now, before }: { now?: number; before?: number }) {
  if (now === undefined || !before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (!pct) return <span className="text-[11.5px] text-ink-3">=</span>;
  return <span className={cn("tabular text-[11.5px] font-medium", pct > 0 ? "text-ok" : "text-danger")}>{`${pct > 0 ? "+" : "−"}${Math.abs(pct)} %`}</span>;
}

function Tile({ label, value, hint, change, i }: { label: string; value: string; hint: string; change?: React.ReactNode; i: number }) {
  return (
    <div className="rise rounded-xl border border-line bg-surface px-4 py-3.5 shadow-card" style={{ animationDelay: `${i * 40}ms` }}>
      <div className="flex items-center justify-between text-[12px] font-medium text-ink-3">
        {label}
        {change}
      </div>
      <div className="tabular mt-1 font-display text-[30px] leading-none">{value}</div>
      <div className="mt-1.5 truncate text-[11.5px] text-ink-3">{hint}</div>
    </div>
  );
}

export function WeeklyReportView({ report: r, weeksBack }: { report: WeeklyReport; weeksBack: number }) {
  const followers = r.totals.followers;
  const learnt = [
    r.format && { label: "Meilleur format", value: r.format.label, note: `${r.format.posts} posts, ${compact(Math.round(r.format.avg))} interactions en moyenne` },
    r.design && { label: "Meilleur design", value: r.design.label, note: `${r.design.posts} posts, ${compact(Math.round(r.design.avg))} interactions en moyenne` },
    r.slot && { label: "Meilleur moment", value: r.slot.label, note: `${r.slot.posts} posts, ${compact(Math.round(r.slot.avg))} interactions en moyenne` },
    r.subjects.length && { label: "Sujets qui marchent", value: r.subjects.join(", "), note: "mots qui reviennent dans tes posts au-dessus de la moyenne" },
  ].filter(Boolean) as { label: string; value: string; note: string }[];

  return (
    <>
      <header className="flex flex-wrap items-end gap-4 border-b border-line px-6 py-5 max-md:px-4">
        <div className="min-w-0">
          <Link href={r.project ? `/projets/${encodeURIComponent(r.project.id)}` : "/stats"} className="mb-2 inline-flex items-center gap-1 text-[12.5px] text-ink-3 hover:text-ink">
            <ArrowLeft className="size-3.5" />
            {r.project ? r.project.name : "Statistiques"}
          </Link>
          <h1 className="font-display text-[30px] leading-none">{r.project ? `La semaine de ${r.project.name}` : "Ta semaine"}</h1>
          <p className="mt-1.5 text-[13px] text-ink-3">
            {r.label}
            {r.ongoing ? " · semaine en cours" : ""}
          </p>
        </div>
        <nav className="ml-auto flex items-center gap-2" aria-label="Changer de semaine">
          <Link href={`/stats/semaine?semaine=${weeksBack + 1}${r.project ? `&projet=${encodeURIComponent(r.project.id)}` : ""}`} className={navClass} aria-disabled={weeksBack >= 52}>
            <ChevronLeft className="size-4" />
            Semaine d&apos;avant
          </Link>
          <Link href={`/stats/semaine?semaine=${weeksBack - 1}${r.project ? `&projet=${encodeURIComponent(r.project.id)}` : ""}`} className={navClass} aria-disabled={weeksBack <= 0}>
            Suivante
            <ChevronRight className="size-4" />
          </Link>
        </nav>
      </header>
      <div className="scroll-thin flex-1 overflow-y-auto px-6 py-5 max-md:px-4">
        <div className="mx-auto flex max-w-5xl flex-col gap-6">
          {r.noStats && (
            <p className="rounded-xl border border-dashed border-line-strong px-4 py-3 text-[13px] text-ink-3">
              Aucune statistique lue pour l&apos;instant. Ouvre « Statistiques » et clique sur « Actualiser » pour remplir ce rapport.
            </p>
          )}

          <section className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
            <Tile label="Posts" value={String(r.totals.posts)} hint={r.sent ? `dont ${r.sent} via Metricove` : "publiés sur tes réseaux"} change={<Change now={r.totals.posts} before={r.before.posts} />} i={0} />
            <Tile label="Vues" value={show(r.totals.views)} hint="des posts de la semaine" change={<Change now={r.totals.views} before={r.before.views} />} i={1} />
            <Tile label="Interactions" value={show(r.totals.interactions)} hint="j'aime, commentaires, partages" change={<Change now={r.totals.interactions} before={r.before.interactions} />} i={2} />
            <Tile label="Abonnés gagnés" value={followers === undefined ? "–" : `${followers > 0 ? "+" : ""}${compact(followers)}`} hint={followers === undefined ? "historique pas encore assez long" : "tous comptes"} i={3} />
          </section>

          <section className="rise" style={{ animationDelay: "120ms" }}>
            <h2 className="mb-2 text-[13px] font-semibold">À faire cette semaine</h2>
            <ol className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface shadow-card">
              {r.advice.map((a, i) => (
                <li key={a} className="flex gap-3 px-4 py-3 text-[14px] leading-snug">
                  <span className="tabular flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent-text">{i + 1}</span>
                  <span className="min-w-0 pt-0.5">{a}</span>
                </li>
              ))}
            </ol>
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rise min-w-0" style={{ animationDelay: "160ms" }}>
              <h2 className="mb-2 text-[13px] font-semibold">Par réseau</h2>
              <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
                <table className="w-full min-w-[320px] text-[13px]">
                  <thead>
                    <tr className="text-[11.5px] text-ink-3">
                      <th className="px-4 py-2 text-left font-medium">Réseau</th>
                      <th className="px-3 py-2 text-right font-medium">Posts</th>
                      <th className="px-3 py-2 text-right font-medium">Vues</th>
                      <th className="px-3 py-2 text-right font-medium">Interactions</th>
                      <th className="py-2 pr-4 pl-3 text-right font-medium">Abonnés</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.networks.map((n) => (
                      <tr key={n.network} className="border-t border-line">
                        <td className="px-4 py-2.5">
                          <span className="flex items-center gap-2 font-medium">
                            <NetworkBadge network={n.network} />
                            {n.label}
                          </span>
                        </td>
                        <td className="tabular px-3 py-2.5 text-right">{n.posts}</td>
                        <td className="tabular px-3 py-2.5 text-right">{show(n.views)}</td>
                        <td className="tabular px-3 py-2.5 text-right">{n.posts ? show(n.interactions) : "–"}</td>
                        <td className={cn("tabular py-2.5 pr-4 pl-3 text-right", n.followers && (n.followers > 0 ? "text-ok" : "text-danger"))}>
                          {n.followers === undefined ? "–" : `${n.followers > 0 ? "+" : ""}${compact(n.followers)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rise min-w-0" style={{ animationDelay: "200ms" }}>
              <h2 className="mb-2 text-[13px] font-semibold">Ce qui marche, sur 4 semaines</h2>
              {learnt.length ? (
                <div className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface shadow-card">
                  {learnt.map((l) => (
                    <div key={l.label} className="px-4 py-3">
                      <p className="text-[12px] font-medium text-ink-3">{l.label}</p>
                      <p className="mt-0.5 text-[15px] font-semibold first-letter:uppercase">{l.value}</p>
                      <p className="mt-0.5 text-[12px] text-ink-3">{l.note}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-line-strong px-4 py-6 text-center text-[13px] text-ink-3">Pas encore assez de posts pour dire ce qui marche le mieux.</p>
              )}
            </section>
          </div>

          <section className="rise" style={{ animationDelay: "240ms" }}>
            <h2 className="mb-2 text-[13px] font-semibold">Meilleurs posts de la semaine</h2>
            {r.top.length ? (
              <div className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface shadow-card">
                {r.top.map((p, i) => (
                  <div key={`${p.publishedAt}-${i}`} className="flex items-center gap-3 px-4 py-3">
                    <NetworkBadge network={p.network} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium">{p.caption}</p>
                      <p className="text-[12px] text-ink-3">
                        {new Intl.DateTimeFormat("fr-CH", { timeZone: "Europe/Zurich", weekday: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(p.publishedAt))}
                        {p.format ? ` · ${p.format}` : ""}
                      </p>
                    </div>
                    <div className="tabular shrink-0 text-right text-[12.5px]">
                      <p className="font-semibold">{compact(p.interactions)} interactions</p>
                      <p className="text-ink-3">{p.views === undefined ? "" : `${compact(p.views)} vues`}</p>
                    </div>
                    {p.url && (
                      <a href={p.url} target="_blank" rel="noreferrer" className="shrink-0 rounded-md p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink" title="Ouvrir sur le réseau">
                        <ExternalLink className="size-4" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-line-strong px-4 py-6 text-center text-[13px] text-ink-3">Aucun post publié cette semaine.</p>
            )}
          </section>
          {r.designs.length > 0 && (
            <section className="rise" style={{ animationDelay: "280ms" }}>
              <h2 className="mb-2 text-[13px] font-semibold">Par design, sur 4 semaines</h2>
              <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[12px] text-ink-3">
                      <th className="px-4 py-2 font-medium">Design</th>
                      <th className="px-4 py-2 text-right font-medium">Posts</th>
                      <th className="px-4 py-2 text-right font-medium">Vues par post</th>
                      <th className="px-4 py-2 text-right font-medium">Interactions par post</th>
                    </tr>
                  </thead>
                  <tbody className="tabular divide-y divide-line">
                    {r.designs.map((d) => (
                      <tr key={d.label}>
                        <td className="max-w-[320px] truncate px-4 py-2.5 font-medium">{d.label}</td>
                        <td className="px-4 py-2.5 text-right">{d.posts}</td>
                        <td className="px-4 py-2.5 text-right">{d.views === undefined ? "–" : compact(d.views)}</td>
                        <td className="px-4 py-2.5 text-right">{String(d.interactions).replace(".", ",")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-1.5 text-[12px] text-ink-3">Un post compte une fois par réseau. Il faut une quinzaine de posts par design pour que la différence veuille dire quelque chose.</p>
            </section>
          )}
          <p className="text-[12px] text-ink-3">
            Les vues et interactions sont celles que les réseaux donnent aujourd&apos;hui pour les posts publiés cette semaine. Le rapport arrive aussi par mail chaque lundi à 8 h (Réglages → Alertes).
          </p>
        </div>
      </div>
    </>
  );
}
