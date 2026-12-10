import "server-only";
import nodemailer from "nodemailer";
import { getSetting, setSetting } from "./db";

/** Réglages → Alertes : the SMTP account Metricove sends its mails with, and which mails Antoine wants. */
export type MailSettings = {
  host: string;
  port: number;
  /** TLS from the start (port 465). Otherwise STARTTLS when the server offers it (port 587). */
  secure: boolean;
  user: string;
  pass: string;
  /** Sender shown in the mail, e.g. "Metricove <metricove@postmelo.ch>". Left empty: the account itself. */
  from: string;
  /** Where the mails go. */
  to: string;
  /** The summary of the morning (8 h, Zurich). */
  morning: boolean;
  /** The report of the week, Monday morning. */
  weekly: boolean;
  /** A post that failed for good, the Mac gone with work waiting. */
  alerts: boolean;
};

/** What the page sees: everything but the password. */
export type MailOverview = Omit<MailSettings, "pass"> & { hasPass: boolean; ready: boolean };

const KEY = "mail";
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const DEFAULTS: MailSettings = { host: "", port: 587, secure: false, user: "", pass: "", from: "", to: "", morning: true, weekly: true, alerts: true };

export function mailSettings(): MailSettings {
  return { ...DEFAULTS, ...(getSetting<Partial<MailSettings>>(KEY) ?? {}) };
}

export const mailReady = (s = mailSettings()) => !!(s.host && s.port && s.to && (s.from || s.user));

export function mailOverview(): MailOverview {
  const { pass, ...rest } = mailSettings();
  return { ...rest, hasPass: !!pass, ready: mailReady() };
}

/** Saves the fields given. An empty or absent password keeps the one stored unless `clearPass` is set. */
export function saveMailSettings(b: Record<string, unknown>): MailOverview | string {
  const cur = mailSettings();
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
  const next: MailSettings = { ...cur };
  const host = text(b.host, 200);
  if (host !== undefined) {
    if (host && !/^[a-z0-9.-]+$/i.test(host)) return "Serveur SMTP invalide";
    next.host = host;
  }
  if (b.port !== undefined) {
    const port = Number(b.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return "Port invalide";
    next.port = port;
  }
  if (typeof b.secure === "boolean") next.secure = b.secure;
  const user = text(b.user, 200);
  if (user !== undefined) next.user = user;
  if (typeof b.pass === "string" && b.pass) next.pass = b.pass.slice(0, 500);
  if (b.clearPass === true) next.pass = "";
  const from = text(b.from, 200);
  if (from !== undefined) next.from = from;
  const to = text(b.to, 200);
  if (to !== undefined) {
    if (to && !EMAIL.test(to)) return "Adresse de destination invalide";
    next.to = to;
  }
  if (typeof b.morning === "boolean") next.morning = b.morning;
  if (typeof b.weekly === "boolean") next.weekly = b.weekly;
  if (typeof b.alerts === "boolean") next.alerts = b.alerts;
  setSetting(KEY, next);
  return mailOverview();
}

/** Base address of the app for the links in the mails. */
export const appUrl = () => (process.env.PUBLIC_URL || "https://metricove.postmelo.ch").replace(/\/+$/, "");

/** Sends one mail. Throws with a readable message when it fails. */
export async function sendMail(subject: string, html: string, text: string, s = mailSettings()) {
  if (!mailReady(s)) throw new Error("L'envoi de mails n'est pas configuré (Réglages → Alertes).");
  const transport = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.secure,
    auth: s.user ? { user: s.user, pass: s.pass } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    await transport.sendMail({ from: s.from || s.user, to: s.to, subject, html, text });
  } catch (e) {
    const err = e as Error & { code?: string; responseCode?: number };
    if (err.code === "EAUTH" || err.responseCode === 535) throw new Error("Le serveur SMTP refuse l'identifiant ou le mot de passe.");
    if (err.code === "ECONNECTION" || err.code === "ETIMEDOUT" || err.code === "ESOCKET")
      throw new Error(`Impossible de joindre ${s.host}:${s.port}. Vérifie le serveur, le port et le chiffrement.`);
    throw new Error(err.message);
  } finally {
    transport.close();
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A sober mail: a title, blocks of lines, buttons. Plain HTML with inline styles, which every mail app shows. */
export function mailLayout(
  title: string,
  blocks: { heading?: string; lines: string[] }[],
  buttons: { label: string; href: string }[] = [],
  footer = "Tu reçois ce mail parce qu'il est activé dans Réglages → Alertes.",
) {
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#efede8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#181715">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<p style="margin:0 0 18px;font-size:13px;color:#6b675f">Metricove</p>
<div style="background:#fbfaf8;border:1px solid rgba(23,22,20,0.09);border-radius:14px;padding:22px 22px 18px">
<h1 style="margin:0 0 14px;font-size:20px;line-height:1.3;font-weight:600">${esc(title)}</h1>
${blocks
  .map(
    (b) =>
      `${b.heading ? `<h2 style="margin:16px 0 6px;font-size:13px;font-weight:600;color:#57544e;text-transform:uppercase;letter-spacing:.03em">${esc(b.heading)}</h2>` : ""}${b.lines
        .map((l) => `<p style="margin:0 0 6px;font-size:14px;line-height:1.5">${esc(l)}</p>`)
        .join("")}`,
  )
  .join("")}
${buttons.length ? `<p style="margin:18px 0 4px">${buttons.map((b, i) => `<a href="${esc(b.href)}" style="display:inline-block;margin:0 8px 8px 0;padding:9px 16px;border-radius:9px;font-size:14px;font-weight:600;text-decoration:none;${i === 0 ? "background:#ff5a1f;color:#ffffff" : "background:#f4f2ee;color:#181715;border:1px solid rgba(23,22,20,0.16)"}">${esc(b.label)}</a>`).join("")}</p>` : ""}
</div>
<p style="margin:14px 0 0;font-size:12px;color:#6b675f">${esc(footer)}</p>
</div></body></html>`;
  const text = [title, "", ...blocks.flatMap((b) => [...(b.heading ? [b.heading.toUpperCase()] : []), ...b.lines, ""]), ...buttons.map((b) => `${b.label} : ${b.href}`)].join("\n");
  return { html, text };
}
