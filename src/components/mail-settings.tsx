"use client";

import { Loader2, Mail } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

type Overview = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
  to: string;
  morning: boolean;
  weekly: boolean;
  alerts: boolean;
  hasPass: boolean;
  ready: boolean;
};

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Erreur ${res.status}`);
  return body as T;
}

const inputClass =
  "h-10 w-full rounded-lg border border-line-strong bg-surface px-3 text-[14px] outline-none focus:border-accent/60 focus:shadow-[0_0_0_3px_var(--accent-soft)]";

/** Réglages → Alertes : the SMTP account, the morning mail, the alerts. */
export function MailSection({ delay = 0 }: { delay?: number }) {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState("");
  const [form, setForm] = useState({ host: "", port: "587", secure: false, user: "", pass: "", from: "", to: "" });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<"" | "simple" | "digest" | "weekly">("");

  useEffect(() => {
    fetch("/api/settings/mail")
      .then((r) => json<Overview>(r))
      .then((d) => {
        setData(d);
        setForm({ host: d.host, port: String(d.port), secure: d.secure, user: d.user, pass: "", from: d.from, to: d.to });
      })
      .catch((e: Error) => setFailed(e.message));
  }, []);

  const put = async (body: Record<string, unknown>, ok?: string) => {
    const d = await json<Overview>(await fetch("/api/settings/mail", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    setData(d);
    if (ok) toast.success(ok);
    return d;
  };

  const saveAccount = async () => {
    setSaving(true);
    try {
      await put({ ...form, port: Number(form.port) }, "Envoi de mails enregistré");
      setForm((f) => ({ ...f, pass: "" }));
    } catch (e) {
      toast.error("Non enregistré", { description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const test = async (kind: "simple" | "digest" | "weekly") => {
    setTesting(kind);
    try {
      await json(await fetch("/api/settings/mail", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ test: kind }) }));
      toast.success("Mail envoyé", { description: `Regarde la boîte ${data?.to}.` });
    } catch (e) {
      toast.error("Mail non envoyé", { description: (e as Error).message });
    } finally {
      setTesting("");
    }
  };

  const toggle = (key: "morning" | "weekly" | "alerts", value: boolean) => put({ [key]: value }).catch((e: Error) => toast.error("Non enregistré", { description: e.message }));
  const field = (key: keyof typeof form) => ({ value: String(form[key]), onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value })) });

  return (
    <section id="alertes" className="rise scroll-mt-4" style={{ animationDelay: `${delay}ms` }}>
      <h2 className="text-[15px] font-semibold">Alertes et mails</h2>
      <p className="mt-1.5 text-[13px] text-ink-3">
        Metricove t&apos;écrit quand une publication échoue pour de bon, quand ton Mac ne répond plus alors que du travail l&apos;attend, chaque matin à 8 h s&apos;il y a quelque chose à faire, et le lundi avec le rapport de la semaine.
      </p>
      <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
        {!data ? (
          <p className="p-4 text-[13px] text-ink-3">{failed ? `Illisible : ${failed}` : "Lecture…"}</p>
        ) : (
          <>
            <div className="flex flex-col divide-y divide-line">
              <Toggle label="Mail du matin" hint="À 8 h : les posts à valider, les échecs, hier et aujourd'hui, l'état du Mac." on={data.morning} onChange={(v) => toggle("morning", v)} />
              <Toggle label="Rapport de la semaine" hint="Le lundi à 8 h : publications, vues, abonnés gagnés, ce qui marche et trois conseils." on={data.weekly} onChange={(v) => toggle("weekly", v)} />
              <Toggle label="Alertes" hint="Un échec de publication après les nouveaux essais, et le Mac absent plus de 30 min." on={data.alerts} onChange={(v) => toggle("alerts", v)} />
            </div>

            <form
              className="grid gap-3 border-t border-line p-4 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                void saveAccount();
              }}
            >
              <p className="flex items-center gap-2 text-[12.5px] text-ink-2 sm:col-span-2">
                <span className={cn("size-2 rounded-full", data.ready ? "bg-ok" : "bg-warn")} />
                {data.ready ? `Les mails partent vers ${data.to}.` : "Indique le compte mail qui envoie, et l'adresse qui reçoit."}
              </p>
              <label className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
                <span className="text-[12.5px] font-medium text-ink-2">Envoyer à</span>
                <input type="email" className={inputClass} placeholder="toi@exemple.ch" autoComplete="email" {...field("to")} />
              </label>
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="text-[12.5px] font-medium text-ink-2">Serveur SMTP</span>
                <input className={inputClass} placeholder="mail.infomaniak.com" autoComplete="off" {...field("host")} />
              </label>
              <div className="grid grid-cols-[1fr_auto] gap-3">
                <label className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-[12.5px] font-medium text-ink-2">Port</span>
                  <input inputMode="numeric" className={inputClass} {...field("port")} />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[12.5px] font-medium text-ink-2">Chiffrement</span>
                  <select
                    className="h-10 rounded-lg border border-line-strong bg-surface px-2.5 text-[14px] outline-none focus:border-accent/60"
                    value={form.secure ? "ssl" : "starttls"}
                    onChange={(e) => setForm((f) => ({ ...f, secure: e.target.value === "ssl", port: e.target.value === "ssl" && f.port === "587" ? "465" : e.target.value !== "ssl" && f.port === "465" ? "587" : f.port }))}
                  >
                    <option value="starttls">STARTTLS (587)</option>
                    <option value="ssl">SSL (465)</option>
                  </select>
                </label>
              </div>
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="text-[12.5px] font-medium text-ink-2">Identifiant</span>
                <input className={inputClass} placeholder="metricove@exemple.ch" autoComplete="off" {...field("user")} />
              </label>
              <label className="flex min-w-0 flex-col gap-1.5">
                <span className="text-[12.5px] font-medium text-ink-2">Mot de passe</span>
                <input type="password" className={inputClass} placeholder={data.hasPass ? "Enregistré : laisse vide pour le garder" : ""} autoComplete="new-password" {...field("pass")} />
              </label>
              <label className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
                <span className="text-[12.5px] font-medium text-ink-2">Expéditeur (facultatif)</span>
                <input className={inputClass} placeholder="Metricove <metricove@exemple.ch>" autoComplete="off" {...field("from")} />
              </label>
              <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                <Button type="submit" variant="primary" disabled={saving}>
                  {saving && <Loader2 className="size-4 animate-spin" />}
                  Enregistrer
                </Button>
                <Button type="button" disabled={!data.ready || !!testing} onClick={() => test("simple")}>
                  {testing === "simple" ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}
                  Envoyer un mail d&apos;essai
                </Button>
                <Button type="button" variant="ghost" disabled={!data.ready || !!testing} onClick={() => test("digest")}>
                  {testing === "digest" && <Loader2 className="size-4 animate-spin" />}
                  Recevoir le mail du matin maintenant
                </Button>
                <Button type="button" variant="ghost" disabled={!data.ready || !!testing} onClick={() => test("weekly")}>
                  {testing === "weekly" && <Loader2 className="size-4 animate-spin" />}
                  Recevoir le rapport de la semaine
                </Button>
              </div>
              <p className="text-[12px] text-ink-3 sm:col-span-2">Le mot de passe reste sur le serveur : la page ne le relit jamais.</p>
            </form>
          </>
        )}
      </div>
    </section>
  );
}

function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 px-4 py-3">
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-medium">{label}</span>
        <span className="block text-[12.5px] text-ink-3">{hint}</span>
      </span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-[var(--accent)]" />
    </label>
  );
}
