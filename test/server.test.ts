import { describe, expect, it } from "vitest";
import { answerRequest, findServer, isNearby, listRequests, looksRight, readRequest, sendCode, serverAddresses, ServerError, signIn, signOut, tidyTo, type ServerFetch } from "../src/lib/server/client.ts";
import { digitsOf } from "../src/lib/server/code.ts";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const no = (code: string, status: number, details?: unknown, headers?: Record<string, string>) => json({ error: { code, message: "…", details } }, status, headers);
const CONFIG = { region: "intl-us", edition: "intl", selfHosted: true, loginMethods: ["email_link"], storageKinds: [], plans: [] };

/** A network in which only these addresses answer; `after` ms later. */
function net(sites: Record<string, { answer: () => Response; after?: number }>) {
  const asked: string[] = [];
  const told: unknown[] = [];
  const fetch: ServerFetch = (url, init) => {
    asked.push(`${init.method} ${url}`);
    if (init.body) told.push(JSON.parse(String(init.body)));
    const base = Object.keys(sites).find((b) => url.startsWith(`${b}/`));
    return new Promise((yes, fail) => {
      init.signal.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError")));
      if (!base) return void setTimeout(() => fail(new Error("fetch failed: connection refused")), 1);
      setTimeout(() => yes(sites[base]!.answer()), sites[base]!.after ?? 1);
    });
  };
  return { fetch, asked, told };
}
const trouble = async (p: Promise<unknown>) => p.then(() => "fine", (e: unknown) => (e instanceof ServerError ? e.trouble : e));

describe("a server of one's own", () => {
  it("knows what is meant by an address", () => {
    expect(serverAddresses("scan.example.com")).toEqual(["https://scan.example.com"]);
    expect(serverAddresses(" https://Scan.Example.com/ ")).toEqual(["https://scan.example.com"]);
    // Typed on purpose; the page tells that it is not encrypted.
    expect(serverAddresses("http://scan.example.com:8080")).toEqual(["http://scan.example.com:8080"]);
    // At home hardly any server has a certificate, and people don't know the port.
    expect(serverAddresses("nas.local")).toEqual(["https://nas.local", "http://nas.local", "http://nas.local:8787"]);
    expect(serverAddresses("192.168.1.20:8787")).toEqual(["https://192.168.1.20:8787", "http://192.168.1.20:8787"]);
    expect(serverAddresses("http://diskstation")).toEqual(["http://diskstation", "http://diskstation:8787"]);
    expect(serverAddresses("[fd00::1]:8787")).toEqual(["https://[fd00::1]:8787", "http://[fd00::1]:8787"]);
    // Copied from the browser, with the page that was open; or a server behind a path.
    expect(serverAddresses("https://home.example.com/scan/?x=1#top")).toEqual(["https://home.example.com/scan", "https://home.example.com"]);
    for (const x of ["", "  ", "two words", "ftp://nas.local", "me@example.com", "https://", "nas.local:abc"]) expect(serverAddresses(x), x).toEqual([]);
  });

  it("goes unencrypted only nearby", () => {
    for (const x of ["localhost", "nas", "nas.local", "10.0.2.2", "192.168.0.9", "172.16.0.1", "172.31.9.9", "100.101.2.3", "server.home.arpa", "::1", "fe80::1", "fd12::3"]) expect(isNearby(x), x).toBe(true);
    for (const x of ["example.com", "local.example.com", "8.8.8.8", "172.32.0.1", "100.128.0.1", "192.169.0.1", "2001:db8::1", "10.example.com"]) expect(isNearby(x), x).toBe(false);
  });

  it("finds the server, the encrypted one if there is one", async () => {
    const plain = net({ "http://nas.local:8787": { answer: () => json(CONFIG) }, "http://nas.local": { answer: () => new Response("<html>DSM</html>") } });
    expect(await findServer(plain.fetch, "nas.local", 5)).toEqual({ url: "http://nas.local:8787", by: "email" });
    // Both answer, the better one a little later.
    const both = net({ "https://nas.local": { answer: () => json({ ...CONFIG, loginMethods: ["phone_sms"] }), after: 30 }, "http://nas.local": { answer: () => json(CONFIG) } });
    expect(await findServer(both.fetch, "nas.local", 200)).toEqual({ url: "https://nas.local", by: "phone" });
    // Nobody has to wait for a port that never says anything.
    const mute = net({ "https://10.0.0.5": { answer: () => json(CONFIG), after: 4000 }, "http://10.0.0.5": { answer: () => json(CONFIG) } });
    const from = Date.now();
    expect((await findServer(mute.fetch, "10.0.0.5", 50)).url).toBe("http://10.0.0.5");
    expect(Date.now() - from).toBeLessThan(1500);
  });

  it("tells when the codes are in the server's log, because it cannot send any", async () => {
    const at = (c: object) => findServer(net({ "https://s.example.com": { answer: () => json({ ...CONFIG, ...c }) } }).fetch, "s.example.com");
    expect((await at({ codesInLog: ["email_link"] })).inLog).toBe(true);
    expect((await at({ codesInLog: ["phone_sms"] })).inLog).toBeUndefined();
    // A server from before says nothing about it.
    expect((await at({})).inLog).toBeUndefined();
  });

  it("tells what is there instead", async () => {
    expect(await trouble(findServer(net({}).fetch, "nas.local", 5))).toBe("offline");
    expect(await trouble(findServer(net({ "https://example.com": { answer: () => new Response("<html>") } }).fetch, "example.com"))).toBe("other");
    expect(await trouble(findServer(net({ "https://example.com": { answer: () => json({ hello: 1 }) } }).fetch, "example.com"))).toBe("other");
    expect(await trouble(findServer(net({ "https://example.com": { answer: () => json({ ...CONFIG, loginMethods: ["passkey"] }) } }).fetch, "example.com"))).toBe("noSignIn");
    expect(await trouble(findServer(net({ "https://example.com": { answer: () => new Response("Bad gateway", { status: 502 }) } }).fetch, "example.com"))).toBe("server");
    expect(await trouble(findServer(net({}).fetch, "no address"))).toBe("offline");
  });

  it("signs in with a code, and says what is wrong with it", async () => {
    const server = { url: "https://s.example.com", by: "email" as const };
    const at = (answer: () => Response) => net({ [server.url]: { answer } });
    const sent = at(() => json({ ok: true }));
    await sendCode(sent.fetch, server, " Muster@Example.com ", "zh-Hant");
    expect(sent.asked).toEqual(["POST https://s.example.com/v1/auth/email/start"]);
    // The code comes in this language, and so does everything the server writes to a new account later. Not told it is English.
    expect(sent.told).toEqual([{ email: "muster@example.com", locale: "zh-Hant" }]);
    const byPhone = at(() => json({ ok: true }));
    await sendCode(byPhone.fetch, { ...server, by: "phone" }, "+886 912 345 678", "zh-Hant");
    expect(byPhone.asked).toEqual(["POST https://s.example.com/v1/auth/sms/start"]);
    expect(byPhone.told).toEqual([{ phone: "+886912345678", locale: "zh-Hant" }]);
    expect(await trouble(sendCode(at(() => no("validation", 400)).fetch, server, "x@y", "en"))).toBe("email");
    expect(await trouble(sendCode(at(() => no("validation", 400)).fetch, { ...server, by: "phone" }, "12", "en"))).toBe("phone");
    const often = await sendCode(at(() => no("rate_limited", 429, undefined, { "retry-after": "840" })).fetch, server, "a@b.cd", "en").catch((e: unknown) => e as ServerError);
    expect(often).toMatchObject({ trouble: "tooOften", minutes: 14 });

    const device = { name: "Pixel", platform: "android" as const };
    const session = { token: "fss_1", account: { id: "acc" }, deviceId: "d", expiresAt: "2027-01-01T00:00:00Z" };
    expect(await signIn(at(() => json(session)).fetch, server, "Muster@example.com", " 123456 ", device)).toEqual({ baseUrl: server.url, accessToken: "fss_1", to: "muster@example.com", accountId: "acc" });
    for (const [reason, said] of [["invalid", "code"], ["expired", "codeOld"], ["too_many", "codeTries"]]) expect(await trouble(signIn(at(() => no("validation", 400, { reason })).fetch, server, "a@b.cd", "1", device))).toBe(said);
    // Leaving works without the server.
    await expect(signOut(net({}).fetch, { baseUrl: server.url, accessToken: "x" })).resolves.toBeUndefined();
  });

  it("takes addresses and numbers as people write them", () => {
    expect(tidyTo("phone", "+886 912-345-678")).toBe("+886912345678");
    expect(tidyTo("phone", "0049 (170) 1234567")).toBe("+491701234567");
    expect(looksRight("phone", "0912 345 678")).toBe(false);
    expect(looksRight("phone", "138 0013 8000")).toBe(true);
    expect(looksRight("email", " me@example.com")).toBe(true);
    expect(looksRight("email", "me@example")).toBe(false);
    expect(digitsOf("１２３ 456")).toBe("123456");
    expect(digitsOf("Code: 98-76-54, valid 10 min")).toBe("987654");
  });

  it("shows what an AI asks for, also of a kind it doesn't know", async () => {
    const login = { baseUrl: "https://s.example.com", accessToken: "t", to: "", accountId: "" };
    const raw = { id: "p1", kind: "edit", clientName: "Claude", summary: "Claude wants to black out 2 places", documentId: "d1", diff: [{ label: "Page 1", before: null, after: "2 places" }], payload: { tool: "edit", action: { kind: "redact" } }, status: "pending", createdAt: "2026-12-24T10:00:00.000Z", decidedAt: null };
    const list = [raw, { ...raw, id: "p2", payload: { tool: "edit", action: { kind: "rename" } } }, { ...raw, id: "p3", kind: "sing", payload: null, diff: undefined }, { id: 4 }, null];
    const got = await listRequests(net({ [login.baseUrl]: { answer: () => json(list) } }).fetch, login);
    expect(got.map((r) => [r.id, r.onPages, r.rows.length])).toEqual([["p1", true, 1], ["p2", false, 1], ["p3", false, 0]]);
    expect(readRequest({ ...raw, status: "approved", decidedAt: "2026-12-24T11:00:00.000Z", resultDocumentId: "d2" })).toMatchObject({ at: "2026-12-24T11:00:00.000Z", resultId: "d2", documentId: "d1" });
    const answer = (r: Response) => trouble(answerRequest(net({ [login.baseUrl]: { answer: () => r } }).fetch, login, "p1", true));
    expect(await answer(json({ ...raw, status: "approved" }))).toBe("fine");
    expect(await answer(no("conflict", 409))).toBe("gone");
    expect(await answer(no("gone", 410))).toBe("revoked");
    expect(await answer(no("validation", 400))).toBe("cannot");
    expect(await answer(no("unauthorized", 401))).toBe("signedOut");
  });
});
