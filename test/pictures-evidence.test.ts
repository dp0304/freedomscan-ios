import { describe, expect, it } from "vitest";
import { compareFile, readFingerprint, readRecord, type EvidenceRecord } from "../src/lib/pictures/evidence.ts";
import { readExif } from "../src/lib/pictures/exif.ts";
import { checkTimeStamp, readTimeStamp, StampError, timeStampRequest } from "../src/lib/pictures/tsa.ts";
import { FREETSA_REPLY, REPLY_HASH } from "./fixtures/timestamp.ts";

const hexOf = (b: Uint8Array) => Buffer.from(b).toString("hex");

describe("time stamps (RFC 3161)", () => {
  it("asks in the exact bytes openssl writes", () => {
    // openssl ts -query -digest 00…01 -sha256 -cert, nonce 0x8001
    const q = timeStampRequest(`${"00".repeat(31)}01`, Uint8Array.from([0x80, 0x01]));
    expect(hexOf(q)).toBe(`303e0201013031300d060960864801650304020105000420${"00".repeat(31)}01020300800101 01ff`.replace(/ /g, ""));
  });
  it("reads a real answer", () => {
    const s = readTimeStamp(FREETSA_REPLY);
    expect(s.hash).toBe(REPLY_HASH);
    expect(s.time).toMatch(/^2026-12-22T17:1\d:\d\d(\.\d+)?Z$/);
    expect(s.signer).toContain("freetsa");
    expect(() => checkTimeStamp(s, REPLY_HASH)).not.toThrow();
    expect(() => checkTimeStamp(s, "ab".repeat(32))).toThrow(StampError);
    expect(() => checkTimeStamp(s, REPLY_HASH, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(StampError);
  });
  it("says no to refusals and rubbish", () => {
    expect(() => readTimeStamp(Uint8Array.from([0x30, 0x05, 0x30, 0x03, 0x02, 0x01, 0x02]))).toThrow("refused");
    expect(() => readTimeStamp(new TextEncoder().encode("<html>busy</html>"))).toThrow("unreadable");
    expect(() => readTimeStamp(FREETSA_REPLY.slice(0, 900))).toThrow("unreadable");
  });
});

describe("photo records", () => {
  const item = { name: "a.jpg", sha256: "1f".repeat(32), bytes: 10, width: 4, height: 3, takenAt: null, device: null, place: null, coords: null, stamp: null };
  const record: EvidenceRecord = { v: 1, title: "", subject: "", note: "", preparedBy: "", reference: "", preparedAt: "", items: [item] };
  it("finds the original by content, not by name", () => {
    expect(compareFile(record, { sha256: "1F".repeat(32), name: "renamed.jpg" })).toMatchObject({ same: true, index: 0 });
    expect(compareFile(record, { sha256: "2f".repeat(32), name: "a.jpg" })).toEqual({ same: false, named: 0 });
    expect(compareFile(record, { sha256: "2f".repeat(32) })).toEqual({ same: false, named: null });
  });
  it("reads fingerprints from paper and from the QR code", () => {
    expect(readFingerprint("1F1f ".repeat(16))).toBe("1f".repeat(32));
    expect(readFingerprint(`${"1f".repeat(32)}  IMG_1.jpg`)).toBe("1f".repeat(32));
    expect(readFingerprint("1f1f")).toBeNull();
  });
  it("refuses a damaged record", () => {
    expect(readRecord(JSON.stringify(record))).toEqual(record);
    expect(readRecord(JSON.stringify({ ...record, items: [{ ...item, sha256: "x" }] }))).toBeNull();
    expect(readRecord("{")).toBeNull();
  });
});

describe("EXIF", () => {
  /** A JPEG head with one IFD: model, date, and a GPS table. */
  const jpeg = (() => {
    const t: number[] = [];
    const u16 = (v: number) => t.push(v >> 8, v & 255);
    const u32 = (v: number) => t.push(v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255);
    const entry = (id: number, type: number, count: number, value: number) => (u16(id), u16(type), u32(count), u32(value));
    t.push(0x4d, 0x4d, 0, 42);
    u32(8);
    u16(3);
    entry(0x0110, 2, 6, 50); // "Pixel\0"
    entry(0x0132, 2, 20, 56);
    entry(0x8825, 4, 1, 76);
    u32(0);
    for (const c of "Pixel\0") t.push(c.charCodeAt(0));
    for (const c of "2026:12:22 17:08:05\0") t.push(c.charCodeAt(0));
    u16(4);
    entry(1, 2, 2, 0x4e000000); // "N"
    entry(2, 5, 3, 130);
    entry(3, 2, 2, 0x45000000); // "E"
    entry(4, 5, 3, 154);
    u32(0);
    for (const [a, b] of [[25, 1], [2, 1], [90, 10], [121, 1], [30, 1], [0, 1]] as const) (u32(a), u32(b));
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...t];
    return Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  })();
  it("reads time, model and place", () => {
    const f = readExif(jpeg);
    expect(f?.takenAt).toBe("2026-12-22T17:08:05");
    expect(f?.model).toBe("Pixel");
    expect(f?.coords?.lat).toBeCloseTo(25 + 2 / 60 + 9 / 3600, 6);
    expect(f?.coords?.lon).toBeCloseTo(121.5, 6);
  });
  it("is quiet about files without it", () => {
    expect(readExif(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2, ...Array(30).fill(0)]))).toBeNull();
    expect(readExif(new Uint8Array(40))).toBeNull();
  });
});
