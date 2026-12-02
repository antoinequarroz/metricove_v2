import { WeeklyReportView } from "@/components/weekly-report";
import { buildWeeklyReport } from "@/server/weekly-report";

export const dynamic = "force-dynamic";

/** The report of the week. `?semaine=2` goes two weeks back, `?semaine=0` is the week in progress. */
export default async function Page({ searchParams }: { searchParams: Promise<{ semaine?: string }> }) {
  const n = Number((await searchParams).semaine ?? 1);
  const weeksBack = Number.isInteger(n) && n >= 0 && n <= 52 ? n : 1;
  return <WeeklyReportView report={buildWeeklyReport(new Date(), weeksBack)} weeksBack={weeksBack} />;
}
