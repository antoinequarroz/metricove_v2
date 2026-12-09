import { redirect } from "next/navigation";
import { viewer } from "@/server/viewer";

export const dynamic = "force-dynamic";

export default async function Home() {
  // A client admin whose space is not set up yet starts with the guided start (METRI-74).
  const o = (await viewer()).onboarding;
  redirect(o && !o.complete && !o.hidden ? "/bienvenue" : "/calendar");
}
