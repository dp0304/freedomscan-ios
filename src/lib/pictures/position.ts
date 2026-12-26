/**
 * Where the phone is, out of what its sources say: satellites, masts and Wi-Fi around, what it knew a minute ago. How a
 * phone is asked stands in `src/native/position.ts`; which answer to believe is decided here.
 */
export interface Fix {
  lat: number;
  lon: number;
  /** Metres it may be off; null when the source doesn't say. */
  accuracy: number | null;
  altitude: number | null;
  /** When it was measured (milliseconds since 1970). */
  at: number;
}
export interface Where extends Fix {
  /** Address, or "" when the phone has none for this place. */
  place: string;
}
export type WhereState = { state: "off" | "finding" | "denied" | "disabled" | "none"; where: null } | { state: "found"; where: Where };

/** A phone, as far as it can be asked where it is. */
export interface Phone {
  /** Whether the app may ask. "rough": its owner gave the approximate place only. `ask`: the system may put its question. */
  leave: (ask: boolean) => Promise<"exact" | "rough" | null>;
  /** The switch for the whole phone. */
  enabled: () => Promise<boolean>;
  /** What every source found out last. */
  known: () => Promise<Fix[]>;
  /** A new measurement from every source at once, null from one that has none. `stop`: the rest is not needed any more. */
  measure: () => { answers: Promise<Fix | null>[]; stop: () => void };
}

/** Good enough to show at once, as exact as anybody needs, and more than people walk while nobody looks. */
const GOOD = 200;
const ENOUGH = 10;
const STALE = 300_000;
/** For a rough answer the others get this long; after the second time "found" is all there is, or "none" is said. */
const SOON = 4000;
const LONG = 15_000;
/** The system itself gives up after half a minute. Until then satellites may still answer: the first look of a phone without help takes that long. */
const LAST = 35_000;

const off = (f: { accuracy: number | null }): number => f.accuracy ?? 500;
/** Not even the street is certain: such a place is said with how far off it may be, and its coordinates are not. */
export const isRough = (f: { accuracy: number | null }): boolean => off(f) > GOOD;
/** "0.5", "2" */
export const kilometres = (f: { accuracy: number | null }): string => String(off(f) < 1000 ? Math.ceil(off(f) / 100) / 10 : Math.round(off(f) / 1000));
/** How far off by now: people walk on. */
const offBy = (f: Fix, now: number): number => off(f) + (Math.max(0, now - f.at) / 1000) * 1.5;

export function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
const samePlace = (a: Fix, b: Fix): boolean => metres(a, b) <= off(a) + off(b);

/** Whether `f` should take the place of `old`. */
export function better(f: Fix, old: Fix, now: number): boolean {
  // The same place as far as anybody can tell: only for a clearly more exact answer, or the address jumps from door to door.
  if (samePlace(f, old)) return off(f) < 0.6 * off(old);
  return offBy(f, now) < offBy(old, now) || (f.at > old.at && metres(f, old) > offBy(f, now) + offBy(old, now));
}

/**
 * The one of the phone's own that is still worth something: from the last two minutes, and exact enough. An app that may only
 * know the approximate place gets a new one from Android every ten minutes, and between them no answer at all: until then the
 * last one is what there is, and it is said with its two kilometres.
 */
export function bestKnown(all: readonly Fix[], now: number, rough = false): Fix | null {
  const fresh = all.filter((f) => now - f.at <= (rough ? 660_000 : 120_000) && (rough || off(f) <= GOOD));
  return fresh.reduce<Fix | null>((best, f) => (best && offBy(best, now) <= offBy(f, now) ? best : f), null);
}

export interface Search {
  /** Nobody was asked for the permission yet: the system may ask now. */
  ask: boolean;
  /** Found by the look before this one. */
  before: Where | null;
  /** The address of a place; "" without one. */
  name: (f: Fix) => Promise<string>;
  signal: AbortSignal;
  say: (s: WhereState) => void;
}

/**
 * Looks once: says what the phone knows already, then what it measures, a better answer in place of a worse one, until there is
 * nothing left to wait for. Whoever goes away stops it with `signal`.
 */
export async function findPlace(phone: Phone, { ask, before, name, signal, say }: Search): Promise<void> {
  const leave = await phone.leave(ask);
  if (signal.aborted) return;
  if (!leave) return say({ state: "denied", where: null });
  const enabled = await phone.enabled();
  if (signal.aborted) return;
  if (!enabled) return say({ state: "disabled", where: null });

  let shown: Where | null = before && Date.now() - before.at < STALE ? before : null;
  /** Too rough to be shown while a better answer may come. */
  let held: Fix | null = null;
  let turn = 0;
  let address: Promise<void> = Promise.resolve();
  const tell = () => signal.aborted || (shown && say({ state: "found", where: shown }));
  const show = (f: Fix) => {
    const me = ++turn;
    shown = { ...f, place: "" };
    // The address can take its time without a network: the place is said without it then, and once more when it comes.
    const slow = setTimeout(() => me === turn && tell(), SOON);
    address = within(name(f).catch(() => ""), LONG, "").then((place) => {
      clearTimeout(slow);
      if (me !== turn || !shown) return;
      shown = { ...shown, place };
      tell();
    });
  };
  const take = (f: Fix, hold: boolean) => {
    const now = Date.now();
    if (shown) {
      if (better(f, shown, now)) show(f);
      // Still here. Without an address there may be one by now.
      else if (samePlace(f, shown) && f.at > shown.at) {
        if (shown === before && !before.place) show({ ...before, at: f.at });
        else shown = { ...shown, at: f.at };
      }
      return;
    }
    if (!held || better(f, held, now)) held = f;
    if (!hold || !isRough(held)) show(held);
  };

  const known = bestKnown(await phone.known().catch(() => []), Date.now(), leave === "rough");
  if (signal.aborted) return;
  if (known) take(known, false);

  // An approximate place gets no better by asking.
  const { answers, stop } = known && leave === "rough" ? { answers: [], stop: () => undefined } : phone.measure();
  signal.addEventListener("abort", stop);
  await new Promise<void>((end) => {
    let left = answers.length;
    let hold = leave === "exact";
    let open = true;
    const timers = [
      setTimeout(() => {
        hold = false;
        if (held && !shown) show(held);
      }, SOON),
      setTimeout(() => (shown ? done() : say({ state: "none", where: null })), LONG),
      setTimeout(() => done(), LAST),
    ];
    const done = () => {
      open = false;
      timers.forEach(clearTimeout);
      end();
    };
    signal.addEventListener("abort", done);
    if (left === 0) done();
    for (const a of answers)
      void a
        .catch(() => null)
        .then((f) => {
          // Apple's can't be stopped.
          if (!open) return;
          if (f) take(f, hold && left > 1);
          if (--left === 0 || (f && off(f) <= ENOUGH)) done();
        });
  });
  stop();
  if (held && !shown) show(held);
  await address;
  if (signal.aborted) return;
  if (shown) tell();
  else say({ state: "none", where: null });
}

const within = <T>(p: Promise<T>, ms: number, otherwise: T): Promise<T> =>
  new Promise((done) => {
    const id = setTimeout(() => done(otherwise), ms);
    void p.then((v) => {
      clearTimeout(id);
      done(v);
    });
  });
