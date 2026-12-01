import { NextResponse } from "next/server";
import { buildDigest } from "@/server/alerts";
import { appUrl, mailLayout, mailOverview, saveMailSettings, sendMail } from "@/server/mailer";

export const dynamic = "force-dynamic";

/** Réglages → Alertes: the SMTP account and the mails wanted (never the password). */
export function GET() {
  return NextResponse.json(mailOverview());
}

/** Saves the fields given (host, port, secure, user, pass, from, to, morning, alerts). */
export async function PUT(req: Request) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const r = saveMailSettings(b);
  if (typeof r === "string") return NextResponse.json({ error: r }, { status: 400 });
  return NextResponse.json(r);
}

/** `{ test: "simple" }` sends a short mail; `{ test: "digest" }` sends the summary of the morning as it is now. */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { test?: string };
  try {
    if (b.test === "digest") {
      const d = buildDigest();
      if (!d) return NextResponse.json({ error: "Rien à résumer pour l'instant : pas de mail du matin aujourd'hui." }, { status: 409 });
      await sendMail(`[Essai] ${d.subject}`, d.html, d.text);
    } else {
      const m = mailLayout("L'envoi de mails fonctionne", [{ lines: ["Metricove pourra te prévenir des échecs de publication, du Mac déconnecté, et t'envoyer le mail du matin."] }], [{ label: "Ouvrir Metricove", href: appUrl() }]);
      await sendMail("Metricove : mail d'essai", m.html, m.text);
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
