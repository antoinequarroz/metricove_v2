import "server-only";
import { cookies } from "next/headers";
import type { AppState } from "@/lib/types";
import { safeEqual, SESSION_COOKIE } from "./auth";
import { listSpaces } from "./db";
import { currentSessionToken } from "./password";
import { currentRole, currentSpace, MAIN_SPACE } from "./space";
import { MEMBER_COOKIE } from "./space-members";
import { spaceRules } from "./space-team";
import { onboardingOf } from "./onboarding";

/** Who looks at the app (METRI-72): the space shown, and whether it is Antoine (the owner) or one of his clients. */
export async function viewer(): Promise<NonNullable<AppState["space"]>> {
  const id = currentSpace() ?? MAIN_SPACE;
  const name = listSpaces().find((s) => s.id === id)?.name ?? "";
  const expected = await currentSessionToken();
  const jar = await cookies();
  const cookie = jar.get(SESSION_COOKIE)?.value;
  const owner = !expected || (!!cookie && safeEqual(cookie, expected));
  // Their role in the space (METRI-73): what the page shows; the server checks it again at each request.
  const email = owner ? undefined : jar.get(MEMBER_COOKIE)?.value?.toLowerCase();
  const role = owner ? "admin" : currentRole();
  // L'accueil guidé (METRI-74): where an admin of a client space stands, for the menu.
  const o = role === "admin" ? onboardingOf(id) : undefined;
  const onboarding = o && { progress: o.progress, total: o.steps.length, complete: o.complete, hidden: o.hidden };
  return { id, name, owner, viewing: owner && id !== MAIN_SPACE, role, email, creatorsPublish: id === MAIN_SPACE || spaceRules(id).creatorsPublish, onboarding };
}
