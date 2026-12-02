import { redirect } from "next/navigation";

/** The accounts moved to Réglages → Comptes et connexions; projects have their own page. */
export default function Page() {
  redirect("/settings#comptes");
}
