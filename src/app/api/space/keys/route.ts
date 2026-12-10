import { NextResponse } from "next/server";
import { checkKey, setSpaceAudioKey, spaceKeysOverview } from "@/server/audio-ai";
import { currentSpace, MAIN_SPACE } from "@/server/space";

export const dynamic = "force-dynamic";

/** A client space's own ElevenLabs and Google keys (espaces clients). Admins only (the middleware). Never a key back. */
function space() {
  const s = currentSpace() ?? MAIN_SPACE;
  return s === MAIN_SPACE ? undefined : s;
}

export function GET() {
  const s = space();
  if (!s) return NextResponse.json({ error: "Tes clés sont dans Réglages → Voix et musique" }, { status: 400 });
  return NextResponse.json(spaceKeysOverview(s));
}

/** { provider: "elevenlabs" | "google", key }: sets (checked with the provider first) or removes (empty) a key. */
export async function PUT(req: Request) {
  const s = space();
  if (!s) return NextResponse.json({ error: "Tes clés sont dans Réglages → Voix et musique" }, { status: 400 });
  const b = (await req.json().catch(() => ({}))) as { provider?: unknown; key?: unknown };
  if (b.provider !== "elevenlabs" && b.provider !== "google") return NextResponse.json({ error: "Fournisseur inconnu" }, { status: 400 });
  if (typeof b.key !== "string" || b.key.length > 300 || /\s/.test(b.key.trim())) return NextResponse.json({ error: "Clé invalide" }, { status: 400 });
  const key = b.key.trim();
  if (key && (await checkKey(b.provider, key)) === false) return NextResponse.json({ error: b.provider === "elevenlabs" ? "ElevenLabs refuse cette clé" : "Google refuse cette clé" }, { status: 400 });
  setSpaceAudioKey(s, b.provider, key);
  return NextResponse.json(spaceKeysOverview(s));
}
