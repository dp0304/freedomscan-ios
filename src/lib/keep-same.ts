/**
 * The new value, made of the old one's parts wherever nothing changed. A list that is read again then hands the
 * same objects to its rows, and only the rows that changed are drawn again; when nothing changed at all, the old
 * value itself comes back. For plain data: objects, arrays, sets of simple values.
 */
export function keepSame<T>(was: unknown, now: T): T {
  if (Object.is(was, now) || typeof was !== "object" || typeof now !== "object" || was === null || now === null) return now;
  if (Array.isArray(now)) return (Array.isArray(was) ? keepArray(was, now) : now) as T;
  if (now instanceof Set) return (was instanceof Set && was.size === now.size && [...now].every((x) => was.has(x)) ? was : now) as T;
  if (!isPlain(was) || !isPlain(now)) return now;
  const keys = Object.keys(now);
  let same = keys.length === Object.keys(was).length;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    out[k] = keepSame(was[k], now[k]);
    if (out[k] !== was[k] || !(k in was)) same = false;
  }
  return (same ? was : out) as T;
}

/** Records are found again by their id: a new one at the top moves all others by one place. */
function keepArray(was: readonly unknown[], now: readonly unknown[]): readonly unknown[] {
  const known = new Map<string, unknown>();
  for (const x of was) if (idOf(x) !== null) known.set(idOf(x) as string, x);
  let same = was.length === now.length;
  const out = now.map((x, i) => {
    const id = idOf(x);
    const kept = keepSame(id === null ? was[i] : known.get(id), x);
    if (!Object.is(kept, was[i])) same = false;
    return kept;
  });
  return same ? was : out;
}

const isPlain = (v: object): v is Record<string, unknown> => {
  const p: unknown = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

const idOf = (v: unknown): string | null => {
  const id = typeof v === "object" && v !== null ? (v as { id?: unknown }).id : null;
  return typeof id === "string" ? id : null;
};
