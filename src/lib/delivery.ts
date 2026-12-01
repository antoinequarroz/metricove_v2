/** Minutes before each automatic retry of a failed publication: after the first failure, then after the second. */
export const RETRY_DELAYS_MIN = [5, 30] as const;

/**
 * Errors that a new try will not fix: an account to reconnect, a file or format the network refuses, a quota.
 * Everything else (network, "internal", rate limit, a network still processing) is worth trying again.
 */
const PERMANENT = [
  /reconnect/i,
  /non relié/i,
  /n'est pas configuré/i,
  /exige (une|un)/i,
  /n'accepte que/i,
  /ne publie que/i,
  /retirez|réimportez|refaites/i,
  /supprimée? de la bibliothèque/i,
  /quota/i,
  /n'autorise pas/i,
  /aucun compte trouvé/i,
  /\b(401|403)\b/,
];

export const isPermanentError = (error: string) => PERMANENT.some((re) => re.test(error));

/**
 * When to try a failed post again, or undefined when it failed for good: a permanent error on every account
 * that failed, or no retry left. `attempts` counts the tries made so far, this one included.
 */
export function nextRetry(attempts: number, errors: string[], now = new Date()): Date | undefined {
  if (!errors.length || errors.every(isPermanentError)) return undefined;
  const delay = RETRY_DELAYS_MIN[attempts - 1];
  return delay === undefined ? undefined : new Date(now.getTime() + delay * 60_000);
}
