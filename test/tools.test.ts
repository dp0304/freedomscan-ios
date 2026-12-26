import { describe, expect, it } from "vitest";
import { listLibraryFiles } from "../src/lib/library/export.ts";
import { MemoryFileStore } from "../src/lib/library/files.ts";
import { grantConsent, initialOnboarding, withdrawConsent } from "../src/lib/onboarding.ts";

const bytes = (n: number) => new Uint8Array(n).fill(7);

describe("export everything", () => {
  it("lists the user's files with their folders and leaves the system folder out", async () => {
    const files = new MemoryFileStore();
    for (const path of [".freedomscan/thumbnails/a/thumb.jpg", "Work/2026/a.pdf", "Inbox/b.pdf", "c.pdf"]) await files.write(path, bytes(3));
    expect(await listLibraryFiles(files)).toEqual(["Inbox/b.pdf", "Work/2026/a.pdf", "c.pdf"]);
  });
});

describe("consent from settings (CN)", () => {
  it("withdraw enters basic mode; agree leaves it; no-op where consent is not required", () => {
    const cn = { ...initialOnboarding({ requiresConsent: true }), consent: "agreed" as const };
    const w = withdrawConsent(cn, "2026-12-21T10:00:00");
    expect(w).toMatchObject({ consent: "declined", basicMode: true });
    expect(grantConsent(w, "2026-12-22T10:00:00")).toMatchObject({ consent: "agreed", basicMode: false, consentAt: "2026-12-22T10:00:00" });
    const intl = initialOnboarding({ requiresConsent: false });
    expect(withdrawConsent(intl, "x")).toBe(intl);
  });
});

