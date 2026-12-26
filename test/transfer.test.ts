import { describe, expect, it } from "vitest";
import type { ServerEvent, TransferServer } from "../src/native/fs-share.ts";
import { canImport, emptyTransfer, isMoving, transfer, transferSession, type TransferAction, type TransferState } from "../src/lib/transfer.ts";

const go = (s: TransferState, ...actions: TransferAction[]) => actions.reduce(transfer, s);
const info = { port: 8080, code: "482913", addresses: [{ host: "192.168.1.2", kind: "wifi" as const }] };
const out = (o: Partial<Extract<ServerEvent, { type: "out" }>>): ServerEvent => ({ type: "out", state: "running", key: "a", look: false, id: 1, name: "a.pdf", computer: "Mac", total: 100, bytes: 50, ...o });
const come = (o: Partial<Extract<ServerEvent, { type: "in" }>>): ServerEvent => ({ type: "in", state: "running", id: 7, name: "x.pdf", computer: "Mac", total: 100, bytes: 10, ...o });

describe("send to computer", () => {
  it("counts a download when it is finished, not when somebody only looks", () => {
    let s = go(emptyTransfer, { type: "opened", info }, { type: "enter", computer: "Mac" }, out({}));
    expect(s.sent.a).toEqual({ state: "running", part: 0.5 });
    expect(isMoving(s)).toBe(true);
    s = go(s, out({ state: "done", bytes: 100 }), out({ id: 2, key: "b", look: true, state: "done" }), out({ id: 3, key: "b", state: "part" }));
    expect(s.sent).toEqual({ a: { state: "done", part: 1 } });
    expect(isMoving(s)).toBe(false);
    // The ZIP takes all of them along.
    s = go(s, { type: "offered", keys: ["a", "b"] }, out({ id: 4, key: "", state: "done" }));
    expect(s.sent.b).toEqual({ state: "done", part: 1 });
  });

  it("a file from the computer goes from coming to stored; a broken one can be forgotten", () => {
    let s = go(emptyTransfer, { type: "opened", info }, come({}), come({ bytes: 60 }));
    expect(s.received).toEqual([{ id: 7, name: "x.pdf", total: 100, bytes: 60, state: "coming", uri: "" }]);
    s = go(s, come({ state: "done", bytes: 100, uri: "file:///x" }));
    expect(s.received[0]).toMatchObject({ state: "storing", uri: "file:///x" });
    s = go(s, { type: "stored", id: 7, docId: "d" }, come({ id: 8, state: "broken" }));
    expect(s.received.map((r) => r.state)).toEqual(["broken", "stored"]);
    expect(go(s, { type: "forget", id: 8 }).received.map((r) => r.id)).toEqual([7]);
  });

  it("keeps what came in when it is opened again", () => {
    const s = go(emptyTransfer, { type: "opened", info }, { type: "enter", computer: "Mac" }, come({ state: "done" }), { type: "stopped", reason: "idle" });
    expect(s).toMatchObject({ phase: "idle", computers: [] });
    expect(go(s, { type: "restart" })).toMatchObject({ phase: "starting", computers: [], received: [{ id: 7 }] });
  });

  it("knows what the library takes", () => {
    expect(["a.PDF", "b.jpeg", "c.heic", "d.md"].every(canImport)).toBe(true);
    expect(["a.docx", "b.mp4", "pdf"].some(canImport)).toBe(false);
  });
});

describe("one page for the whole app", () => {
  /** A server as the phone has it: one at a time, numbers its transfers from 1. */
  function phone() {
    const log: string[] = [];
    const taken: string[] = [];
    let tell: ((e: ServerEvent) => void) | null = null;
    let servers = 0;
    const session = transferSession({
      open: async (onEvent): Promise<TransferServer> => {
        const n = ++servers;
        log.push(`open ${n}`);
        tell = onEvent;
        return { info: { ...info, code: `00000${n}` }, setFiles: (f) => log.push(`files ${f.map((x) => x.key).join()}`), touch: () => undefined, stop: async () => void log.push(`stop ${n}`) };
      },
      take: async ({ name, uri }) => {
        taken.push(name);
        if (name === "broken.pdf") throw new Error("no room");
        return name.endsWith(".pdf") ? { docId: `doc of ${name}` } : { uri: `${uri} kept` };
      },
    });
    const settled = () => new Promise((r) => setTimeout(r, 0));
    return { session, log, taken, settled, say: (e: ServerEvent) => tell?.(e) };
  }
  const done = (id: number, name: string) => come({ id, name, state: "done", bytes: 100, uri: `file:///${name}` });

  it("two screens on top of each other: one server, every file is taken in once, the lower one goes on", async () => {
    const { session, log, taken, settled, say } = phone();
    const leaveLower = session.join();
    await settled();
    say({ type: "enter", computer: "Mac" });
    session.choose(() => ["a"]);
    const leaveUpper = session.join();
    session.choose((ids) => [...ids, "b"]);
    say(done(1, "x.pdf"));
    await settled();
    expect(log).toEqual(["open 1"]);
    expect(taken).toEqual(["x.pdf"]);
    expect(session.get()).toMatchObject({ screens: 2, chosen: ["a", "b"], state: { phase: "open", computers: ["Mac"], received: [{ state: "stored", docId: "doc of x.pdf" }] } });
    leaveUpper();
    await settled();
    expect(log).toEqual(["open 1"]);
    expect(session.get()).toMatchObject({ screens: 1, state: { phase: "open", code: "000001" } });
    leaveLower();
    await settled();
    expect(log).toEqual(["open 1", "stop 1"]);
    expect(session.get()).toMatchObject({ screens: 0, chosen: [], state: emptyTransfer });
  });

  it("left and opened again at once: the old server is closed first, and nothing of it is left", async () => {
    const { session, log, settled, say } = phone();
    const leave = session.join();
    await settled();
    const late = say;
    leave();
    session.choose(() => ["late"]);
    session.join();
    late({ type: "enter", computer: "Mac" });
    await settled();
    expect(log).toEqual(["open 1", "stop 1", "open 2"]);
    expect(session.get()).toMatchObject({ chosen: [], state: { phase: "open", code: "000002", computers: [] } });
  });

  it("after closing by itself: a new number, and files of both servers have their own rows", async () => {
    const { session, settled, say } = phone();
    session.join();
    await settled();
    say(done(1, "table.xlsx"));
    say(done(2, "broken.pdf"));
    say({ type: "stopped", reason: "idle" });
    expect(session.get().state.phase).toBe("idle");
    session.restart();
    await settled();
    say(done(1, "y.pdf"));
    await settled();
    expect(session.get().state.code).toBe("000002");
    expect(session.get().state.received.map((r) => [r.name, r.state, r.uri])).toEqual([
      ["y.pdf", "stored", "file:///y.pdf"],
      ["broken.pdf", "file", "file:///broken.pdf"],
      ["table.xlsx", "file", "file:///table.xlsx kept"],
    ]);
  });
});
