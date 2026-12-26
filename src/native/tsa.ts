/** Asks a public time stamp server. Only the file's fingerprint and a random number leave the phone. */
import { checkTimeStamp, readTimeStamp, StampError, timeStampRequest, type TimeStamp } from "../lib/pictures/tsa.ts";
import { netFetch } from "./net.ts";

export async function requestTimeStamp(server: string, sha256: string, signal?: AbortSignal): Promise<{ stamp: TimeStamp; token: Uint8Array }> {
  if (!/^https:\/\//i.test(server)) throw new StampError("refused");
  const nonce = Uint8Array.from({ length: 8 }, () => Math.floor(Math.random() * 256));
  const stop = new AbortController();
  const id = setTimeout(() => stop.abort(), 20_000);
  const cancel = () => stop.abort();
  signal?.addEventListener("abort", cancel);
  try {
    const res = await netFetch(server, { method: "POST", headers: { "Content-Type": "application/timestamp-query", Accept: "application/timestamp-reply" }, body: timeStampRequest(sha256, nonce) as Uint8Array<ArrayBuffer>, signal: stop.signal });
    if (!res.ok) throw new StampError("refused");
    const token = new Uint8Array(await res.arrayBuffer());
    const stamp = readTimeStamp(token);
    checkTimeStamp(stamp, sha256, nonce);
    return { stamp, token };
  } finally {
    clearTimeout(id);
    signal?.removeEventListener("abort", cancel);
  }
}
