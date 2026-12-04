import { cookies } from "next/headers";
import { safeNext } from "@/lib/utils";
import { SESSION_COOKIE } from "@/server/auth";
import { finishSignIn, PENDING_COOKIE } from "@/server/compte";
import { addMember, createSpace, memberOf } from "@/server/db";
import { currentSessionToken, mediaSecret, SESSION_MAX_AGE } from "@/server/password";
import { MAIN_SPACE, signSpace, SPACE_COOKIE, spaceSession } from "@/server/space";

export const dynamic = "force-dynamic";

const secure = () => (process.env.NODE_ENV === "production" ? "; Secure" : "");

// Relative addresses stay on this app whatever sits in front of it.
function go(location: string, session?: string, space?: string) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", `${PENDING_COOKIE}=; Path=/api/auth/compte; HttpOnly; SameSite=Lax; Max-Age=0${secure()}`);
  if (session) headers.append("Set-Cookie", `${SESSION_COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secure()}`);
  if (session && space) headers.append("Set-Cookie", `${SPACE_COOKIE}=${signSpace(space, mediaSecret())}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secure()}`);
  return new Response(null, { status: 302, headers });
}

/** The Compte Postmelo sends the person back here: open the same session as the password does. */
export async function GET(req: Request) {
  try {
    const person = await finishSignIn(req.url, (await cookies()).get(PENDING_COOKIE)?.value);
    // Espaces clients (METRI-72): the administrators of the Compte are Antoine ("main"); anyone else enters their
    // own space, made empty on their first visit. Nobody else ever sees Antoine's projects.
    const known = memberOf(person.email);
    let space = person.role === "admin" ? MAIN_SPACE : known?.spaceId;
    if (!space) {
      space = createSpace(person.name || person.email).id;
      addMember(person.email, space, person.name);
    }
    console.log(`[compte] connexion de ${person.email} (espace ${space})`);
    const session = (await currentSessionToken()) ?? undefined;
    return go(safeNext(person.next) || "/", session && space !== MAIN_SPACE ? spaceSession(session, space) : session, space);
  } catch (error) {
    return go(`/login?erreur=${encodeURIComponent((error as Error).message)}`);
  }
}
