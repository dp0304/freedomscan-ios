/** What stopped something, as far as the message of the system or of a library tells. */
import { isSyncError, LIBRARY_GONE } from "@freedomscan/sync";

export type Cause = "er.space" | "er.memory" | "er.offline" | "er.fileGone";

const SAYS: readonly (readonly [Cause, RegExp])[] = [
  ["er.space", /ENOSPC|no space left|disk is full|SQLITE_FULL|not enough (space|storage)/i],
  ["er.memory", /out ?of ?memory|failed to allocate|allocation failed|bad.?alloc|\bOOM\b|memory limit/i],
  ["er.offline", /network|offline|resolve host|(failed|unable|could not|cannot) to? ?connect|connection (refused|reset|abort|closed|failed)|timed? ?out|fetch failed|\bECONN|\bENOTFOUND/i],
  ["er.fileGone", /ENOENT|no ?such ?file|file ?not ?found|does(n't| not) exist/i],
];

/** Our own mistakes, as Hermes puts them: "Property 'x' doesn't exist" is no file that is gone. */
const OURS = /\bProperty '[^']*' doesn't exist|is not a function|of (undefined|null)\b/;

/** The key of a sentence for the user; null: nothing to tell from it. */
export const causeOf = (message: string): Cause | null => (OURS.test(message) ? null : (SAYS.find(([, says]) => says.test(message))?.[0] ?? null));

/**
 * Why a backup place did not take or give something: an error from the connect form, or the text a finished pass left. Of what a server
 * answers only the number is shown (it helps whoever looks after the server), never the address and the page of HTML that come with it.
 */
export function syncCause(e: unknown): { key: string; status?: string } {
  const raw = e instanceof Error ? e.message : String(e);
  const code = isSyncError(e) ? e.code : null;
  // Before the codes: it is a "not found" of its own, and nothing is wrong with the address.
  if (raw === LIBRARY_GONE) return { key: "er.sync.gone" };
  // "fetch failed: …" is how the phone's own fetch says that nobody answered.
  if (code === "offline" || /network unavailable|fetch failed|timed? ?out/i.test(raw)) return { key: "er.sync.offline" };
  // The key store lost the password (a phone set up from a backup of the old one): trying again would not help.
  if (code === "auth_expired" || /HTTP 401\b|missing credentials/.test(raw)) return { key: "er.sync.auth" };
  if (code === "forbidden" || /HTTP 403\b/.test(raw)) return { key: "er.sync.forbidden" };
  if (code === "quota_exceeded" || /HTTP 507\b|quota/i.test(raw)) return { key: "er.sync.full" };
  // Something else than the expected server answers there.
  if (code === "not_found" || /HTTP (404|405|409)\b|invalid JSON/.test(raw)) return { key: "er.sync.address" };
  const status = /\bHTTP (\d{3})\b/.exec(raw)?.[1];
  return status ? { key: "er.sync.server", status } : { key: "er.failed" };
}
