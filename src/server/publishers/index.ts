import { demoPublisher } from "./demo";
import { postizPublisher } from "./postiz";
import { tregPublisher } from "./treg";
import type { Publisher } from "./types";
import { hasAppTregTeams } from "../treg-teams";

/**
 * PUBLISHER=treg or postiz for real publishing. Without PUBLISHER, a treg team added in Réglages (METRI-25) is enough
 * for treg; otherwise it is demo mode.
 */
export function getPublisher(): Publisher {
  if (process.env.PUBLISHER === "treg") return tregPublisher;
  if (process.env.PUBLISHER === "postiz") return postizPublisher;
  if (!process.env.PUBLISHER?.trim() && hasAppTregTeams()) return tregPublisher;
  return demoPublisher;
}
