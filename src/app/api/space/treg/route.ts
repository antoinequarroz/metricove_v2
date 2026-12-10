// The treg teams of the current space: a client admin connects their own networks (espaces clients). The same as
// Réglages → Comptes for Antoine (/api/settings/treg), narrowed to the space by src/server/treg-teams.ts.
export { GET, POST } from "@/app/api/settings/treg/route";
export const dynamic = "force-dynamic";
