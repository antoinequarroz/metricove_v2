import "server-only";
import { cookies } from "next/headers";
import type { AppState } from "@/lib/types";
import { safeEqual, SESSION_COOKIE } from "./auth";
import { listSpaces } from "./db";
import { currentSessionToken } from "./password";
import { currentSpace, MAIN_SPACE } from "./space";

/** Who looks at the app (METRI-72): the space shown, and whether it is Antoine (the owner) or one of his clients. */
export async function viewer(): Promise<NonNullable<AppState["space"]>> {
  const id = currentSpace() ?? MAIN_SPACE;
  const name = listSpaces().find((s) => s.id === id)?.name ?? "";
  const expected = await currentSessionToken();
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  const owner = !expected || (!!cookie && safeEqual(cookie, expected));
  return { id, name, owner, viewing: owner && id !== MAIN_SPACE };
}
