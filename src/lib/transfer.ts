/** What the "send to computer" screen shows, made from the events of the phone's little server. */
import type { LanAddress, OfferedFile, ServerEvent, ServerInfo, TransferServer } from "../native/fs-share.ts";

/** A file that comes from the computer. */
export interface Received {
  id: number;
  name: string;
  total: number;
  bytes: number;
  /**
   * `coming`, then `storing` while it becomes a document, `stored` when it is one; `file`: the
   * library has no use for it (a Word file), it waits to be saved elsewhere; `broken`: cut off.
   */
  state: "coming" | "storing" | "stored" | "file" | "broken";
  uri: string;
  docId?: string;
}

/** What has happened to an offered file. */
export interface Sent {
  state: "running" | "done" | "broken";
  /** 0..1 */
  part: number;
}

export interface TransferState {
  phase: "starting" | "open" | "idle" | "failed";
  code: string;
  port: number;
  addresses: LanAddress[];
  /** Computers that have given the number, newest last. */
  computers: string[];
  /** Somebody kept guessing: the number no longer works for anybody new. */
  guessing: boolean;
  /** Files that can be fetched now (the ZIP holds all of them). */
  offered: string[];
  sent: Record<string, Sent>;
  received: Received[];
}

export type TransferAction =
  | { type: "opened"; info: ServerInfo }
  | { type: "failed" }
  | { type: "restart" }
  | { type: "offered"; keys: string[] }
  | { type: "stored"; id: number; docId: string }
  | { type: "kept"; id: number; uri: string }
  | { type: "forget"; id: number }
  | ServerEvent;

export const emptyTransfer: TransferState = { phase: "starting", code: "", port: 0, addresses: [], computers: [], guessing: false, offered: [], sent: {}, received: [] };

export function transfer(s: TransferState, a: TransferAction): TransferState {
  const change = (id: number, next: Partial<Received>): TransferState => ({ ...s, received: s.received.map((r) => (r.id === id ? { ...r, ...next } : r)) });
  switch (a.type) {
    case "opened":
      return { ...s, phase: "open", code: a.info.code, port: a.info.port, addresses: a.info.addresses };
    case "failed":
      return { ...s, phase: "failed" };
    case "restart":
      // What came in before stays on the screen.
      return { ...emptyTransfer, received: s.received };
    case "offered":
      return { ...s, offered: a.keys };
    case "stopped":
      return a.reason === "idle" ? { ...s, phase: "idle", computers: [] } : s;
    case "code":
      return { ...s, code: a.code };
    case "guessing":
      return { ...s, guessing: true };
    case "addresses":
      return { ...s, addresses: a.addresses };
    case "enter":
      return { ...s, computers: [...s.computers.filter((c) => c !== a.computer), a.computer] };
    case "out": {
      // Looking at a file in the browser is not taking it along.
      if (a.look || a.state === "part") return s;
      const keys = a.key ? [a.key] : s.offered;
      const part = a.total > 0 ? a.bytes / a.total : 1;
      const sent = { ...s.sent };
      for (const k of keys) sent[k] = a.state === "done" ? { state: "done", part: 1 } : a.state === "broken" ? { state: "broken", part } : { state: "running", part };
      return { ...s, sent };
    }
    case "in": {
      const next: Received = { id: a.id, name: a.name, total: a.total, bytes: a.bytes, state: a.state === "done" ? "storing" : a.state === "broken" ? "broken" : "coming", uri: a.uri ?? "" };
      return s.received.some((r) => r.id === a.id) ? change(a.id, next) : { ...s, received: [next, ...s.received] };
    }
    case "stored":
      return change(a.id, { state: "stored", docId: a.docId });
    case "kept":
      return change(a.id, { state: "file", uri: a.uri });
    case "forget":
      return { ...s, received: s.received.filter((r) => r.id !== a.id) };
  }
}

/** Something would be cut off when the screen is left now. */
export const isMoving = (s: TransferState): boolean => s.received.some((r) => r.state === "coming" || r.state === "storing") || Object.values(s.sent).some((x) => x.state === "running");

/** What the library can take in; the rest is offered as a file. */
const IMPORTABLE = /\.(pdf|jpe?g|png|webp|heic|heif|gif|bmp|tiff?|txt|md|markdown)$/i;
export const canImport = (name: string): boolean => IMPORTABLE.test(name);

export interface TransferSession {
  state: TransferState;
  /** Documents for the computer. */
  chosen: readonly string[];
  /** So many screens show it. */
  screens: number;
}

/**
 * The phone has one page for the computer, however often its screen is open: a file came in, was
 * opened, and "send to computer" there puts a second screen on top of the first. Both show this
 * session. It starts with the first screen and ends with the last one.
 */
export function transferSession(o: {
  open: (onEvent: (e: ServerEvent) => void) => Promise<TransferServer>;
  /** What becomes of a file that arrived: a document, or a file that waits at `uri` to be saved elsewhere. */
  take: (file: { id: number; name: string; uri: string }) => Promise<{ docId: string } | { uri: string }>;
}) {
  const none: TransferSession = { state: emptyTransfer, chosen: [], screens: 0 };
  let now = none;
  let server: TransferServer | null = null;
  /** The opening that counts; what an earlier server still says is not about this one. */
  let round = 0;
  let line: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const set = (next: TransferSession) => {
    now = next;
    for (const fn of listeners) fn();
  };
  const act = (a: TransferAction) => set({ ...now, state: transfer(now.state, a) });
  /** Opening and closing take a moment and must not overtake each other. */
  const inLine = (step: () => Promise<unknown>) => void (line = line.then(step).catch(() => undefined));

  const take = async (id: number, name: string, uri: string) => {
    const file = await o.take({ id, name, uri }).catch(() => ({ uri }));
    act("docId" in file ? { type: "stored", id, docId: file.docId } : { type: "kept", id, uri: file.uri });
  };
  const open = () => {
    const mine = ++round;
    inLine(async () => {
      if (mine !== round) return;
      try {
        server = await o.open((raw) => {
          if (mine !== round) return;
          // Every server counts from 1, and the rows of an earlier one are still on the screen.
          const e = raw.type === "in" || raw.type === "out" ? { ...raw, id: raw.id + mine * 1e6 } : raw;
          act(e);
          if (e.type === "in" && e.state === "done" && e.uri) void take(e.id, e.name, e.uri);
        });
        if (mine === round) act({ type: "opened", info: server.info });
      } catch {
        if (mine === round) act({ type: "failed" });
      }
    });
  };
  const close = () => {
    round++;
    inLine(async () => {
      const old = server;
      server = null;
      await old?.stop();
    });
  };

  return {
    get: (): TransferSession => now,
    subscribe: (fn: () => void): (() => void) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** A screen opens; returns the function for when it closes. */
    join: (): (() => void) => {
      set({ ...now, screens: now.screens + 1 });
      if (now.screens === 1) open();
      return () => {
        if (now.screens > 1) return set({ ...now, screens: now.screens - 1 });
        close();
        set(none);
      };
    },
    /** Without a screen nothing is offered: a late answer must not end up in the next session. */
    choose: (change: (ids: readonly string[]) => readonly string[]): void => (now.screens > 0 ? set({ ...now, chosen: change(now.chosen) }) : undefined),
    offer: (files: readonly OfferedFile[]): void => {
      server?.setFiles(files);
      act({ type: "offered", keys: files.filter((f) => f.uri).map((f) => f.key) });
    },
    /** After it closed by itself, or because somebody guesses the number: a new server with a new one. */
    restart: (): void => {
      act({ type: "restart" });
      close();
      open();
    },
    /** Somebody uses the screen. */
    touch: (): void => server?.touch(),
    forget: (id: number): void => act({ type: "forget", id }),
  };
}
