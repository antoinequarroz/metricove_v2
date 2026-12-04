import { AppShell } from "@/components/app-shell";
import { suiteApps } from "@/lib/suite";

export const dynamic = "force-dynamic";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell suite={suiteApps(process.env, "metricove")}>{children}</AppShell>;
}
