/** One signed-in Google account: puts its token on every request, and gets a new one when it has run out. */
import type { FetchLike } from "@freedomscan/sync";
import { refreshTokens, type Tokens } from "./oauth.ts";

/** What is kept of it in the key store. The access token is not: it lasts for an hour and is asked for again. */
export interface GoogleKeys {
  clientId: string;
  refreshToken: string;
}

/** Not used for a request that may take longer than it has left. */
const EARLY = 90_000;

export class GoogleSession {
  private tokens: Tokens | null;
  private asking: Promise<Tokens> | null = null;
  private refreshToken: string;

  constructor(
    private readonly net: FetchLike,
    private readonly keys: GoogleKeys,
    private readonly opts: { tokens?: Tokens; now?: () => number; /** Google gave another lasting token: the old one may end. */ onRenewed?: (refreshToken: string) => Promise<void> } = {},
  ) {
    this.tokens = opts.tokens ?? null;
    this.refreshToken = keys.refreshToken;
  }

  private now = (): number => this.opts.now?.() ?? Date.now();

  /** Several requests at once ask for one token. */
  private renew(): Promise<Tokens> {
    this.asking ??= (async () => {
      const t = await refreshTokens(this.net, this.keys.clientId, this.refreshToken, this.now);
      if (t.refreshToken && t.refreshToken !== this.refreshToken) {
        this.refreshToken = t.refreshToken;
        await this.opts.onRenewed?.(t.refreshToken);
      }
      return (this.tokens = t);
    })().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  /**
   * `fetch` for the sync library. A token that can't be renewed for want of a network rejects like any other request
   * without one: taken for a sign-in that has ended, it would send people to the sign-in page in every tunnel.
   */
  readonly fetch: FetchLike = async (input, init = {}) => {
    const go = (t: Tokens): Promise<Response> => {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) if (k.toLowerCase() !== "authorization") headers[k] = v;
      return this.net(input, { ...init, headers: { ...headers, authorization: `Bearer ${t.accessToken}` } });
    };
    const used = this.tokens && this.tokens.expiresAt - EARLY > this.now() ? this.tokens : await this.renew();
    const res = await go(used);
    if (res.status !== 401) return res;
    // Ended before its time. Somebody else may have a new one already.
    return go(this.tokens && this.tokens !== used ? this.tokens : await this.renew());
  };
}
