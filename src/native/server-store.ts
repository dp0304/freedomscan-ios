/**
 * What is asked of the user's own server and kept in memory only: its news, what an AI asks for. One question at a time;
 * what was there stays while nobody answers, and all of it is forgotten with the connection.
 */
import { keepSame } from "../lib/keep-same.ts";
import { ServerError, type ServerLogin } from "../lib/server/client.ts";
import type { SyncSettings } from "../lib/settings.ts";
import { isServerKind } from "../lib/sync/targets.ts";
import { loadCredentials } from "./sync.ts";

/** Where the server of this connection is, and what lets the phone in. */
export async function loginOf(target: Pick<SyncSettings, "targetId">): Promise<ServerLogin> {
  const c = await loadCredentials(target.targetId);
  if (!c?.baseUrl || !c.accessToken) throw new ServerError("signedOut");
  return { baseUrl: c.baseUrl, accessToken: c.accessToken, to: c.to ?? "", accountId: c.accountId ?? "" };
}

export abstract class ServerStore<S extends { error: unknown }> {
  private state: S;
  private readonly none: S;
  private readonly listeners = new Set<() => void>();
  private target: SyncSettings | null = null;
  private asking: Promise<void> | null = null;

  constructor(none: S) {
    this.none = none;
    this.state = none;
  }

  get = (): S => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  protected set(patch: Partial<S>): void {
    const next = keepSame(this.state, { ...this.state, ...patch });
    if (next === this.state) return;
    this.state = next;
    for (const l of [...this.listeners]) l();
  }

  /** Called whenever the place the library is synced with changes. */
  configure(target: SyncSettings | null): void {
    const next = target && isServerKind(target.kind) ? target : null;
    if (next?.targetId === this.target?.targetId) return;
    this.target = next;
    this.asking = null;
    this.forget();
    this.set(this.none);
  }

  /** Whether it is still the same server and account as when `then` was asked for. */
  protected within(): () => boolean {
    const { target } = this;
    return () => target !== null && this.target === target;
  }

  protected login(): Promise<ServerLogin> {
    return this.target ? loginOf(this.target) : Promise.reject(new ServerError("signedOut"));
  }

  /** What the server says now. */
  protected abstract ask(login: ServerLogin): Promise<Partial<S>>;
  /** What is kept beside the state. */
  abstract forget(): void;

  look(): Promise<void> {
    if (!this.target) return Promise.resolve();
    if (this.asking) return this.asking;
    const same = this.within();
    const ask = async () => {
      try {
        const now = await this.ask(await this.login());
        if (same()) this.set({ ...now, error: null });
      } catch (error) {
        // What was there stays: an answer that fails tells soon enough.
        if (same()) this.set({ error } as Partial<S>);
      }
    };
    const asking = ask().finally(() => {
      if (this.asking === asking) this.asking = null;
    });
    return (this.asking = asking);
  }
}
