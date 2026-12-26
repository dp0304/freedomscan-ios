import { USE_CASE_CAMERA_MODE } from "@freedomscan/schema";
import { describe, expect, it } from "vitest";
import { homeTools } from "../src/lib/tools.ts";
import { buildHomeModel, buildUseProfile, folderPreviews, greetingFor, homeSectionOrder, initialCameraMode } from "../src/lib/home.ts";

describe("use profile (§7.4)", () => {
  it("no uses → generic shortcuts and Document mode", () => {
    const p = buildUseProfile([]);
    expect(p.shortcuts).toEqual(["scan", "id_front_back", "extract_text", "compress_to_size"]);
    expect(p.cameraDefaultMode).toBe("document");
  });

  it("first selected use decides the camera mode; 4 shortcuts, the rest under More", () => {
    const p = buildUseProfile(["study", "household"]);
    expect(p.cameraDefaultMode).toBe(USE_CASE_CAMERA_MODE.study);
    expect(p.shortcuts).toHaveLength(4);
    expect(new Set([...p.shortcuts, ...p.moreShortcuts]).size).toBe(p.shortcuts.length + p.moreShortcuts.length);
  });

  it("a requested camera mode wins when valid", () => {
    const p = buildUseProfile(["work"]);
    expect(initialCameraMode(p, "receipt")).toBe("receipt");
    expect(initialCameraMode(p, "nonsense")).toBe(p.cameraDefaultMode);
  });
});

describe("home sections", () => {
  it("study + household → review, handouts, expiring, to-review, family, recent last", () => {
    expect(homeSectionOrder(["study", "household"])).toEqual([
      "review_today",
      "recent_handouts",
      "expiring",
      "to_review",
      "family_recent",
      "recent",
    ]);
  });

  it("drops empty sections but keeps Recent; expiring lists items within 90 days", () => {
    const today = new Date(2026, 11, 21);
    const sections = buildHomeModel({
      uses: ["household"],
      today,
      recent: [],
      toReview: [],
      mistakesDueToday: 0,
      activePackets: [],
      familyRecent: [],
      reminders: [
        { id: "r1", documentId: "a", title: "Passport", dueDate: "2027-03-01", documentType: "passport" },
        { id: "r2", documentId: "b", title: "Car insurance", dueDate: "2027-01-15" },
        { id: "r3", documentId: "c", title: "Far away", dueDate: "2029-01-01" },
      ],
    });
    const ids = sections.map((s) => s.id);
    expect(ids).toEqual(["expiring", "recent"]);
    const expiring = sections[0];
    expect(expiring?.id === "expiring" && expiring.items.map((i) => i.documentId)).toEqual(["b", "a"]);
  });
});

describe("home layout helpers", () => {
  it("home tools: the user's purposes first, then the common ones, seven in all", () => {
    // Who skipped the question gets the ordinary ones, on home and on the page that arranges them.
    const none = homeTools(buildUseProfile([]));
    expect(none).toEqual(["id_card", "text", "word", "excel", "id_photo", "no_handwriting", "translate"]);
    const study = homeTools(buildUseProfile(["study"]));
    expect(study.slice(0, 2)).toEqual(["no_handwriting", "book"]);
    expect(new Set(study).size).toBe(7);
    // "scan" is the scan button's job.
    expect(homeTools(buildUseProfile(["work"]))).not.toContain("scan");
    // A choice made in settings wins.
    expect(homeTools(buildUseProfile(["work"]), ["qr_scan", "count"])).toEqual(["qr_scan", "count"]);
  });

  it("greets by local time", () => {
    expect(greetingFor(new Date(2026, 11, 22, 4, 59))).toBe("evening");
    expect(greetingFor(new Date(2026, 11, 22, 5, 0))).toBe("morning");
    expect(greetingFor(new Date(2026, 11, 22, 11, 59))).toBe("morning");
    expect(greetingFor(new Date(2026, 11, 22, 12, 0))).toBe("afternoon");
    expect(greetingFor(new Date(2026, 11, 22, 18, 0))).toBe("evening");
  });

  it("folder previews count subfolders and pick the three newest documents", () => {
    const folders = [
      { id: "a", path: "Finance", parentId: null },
      { id: "b", path: "Finance/Receipts", parentId: "a" },
      { id: "c", path: "Inbox", parentId: null },
    ];
    const docs = [
      { id: "1", folderPath: "Finance", capturedAt: "2026-01-01T10:00:00" },
      { id: "2", folderPath: "Finance/Receipts", capturedAt: "2026-03-01T10:00:00" },
      { id: "3", folderPath: "Finance", capturedAt: "2026-02-01T10:00:00" },
      { id: "4", folderPath: "Finance/Receipts", capturedAt: "2026-04-01T10:00:00" },
      { id: "5", folderPath: "Financeship", capturedAt: "2026-05-01T10:00:00" },
    ];
    const p = folderPreviews(folders, docs);
    expect(p.map((f) => f.folder.id)).toEqual(["a", "c"]);
    expect(p[0]).toMatchObject({ count: 4, previews: [{ id: "4" }, { id: "2" }, { id: "3" }] });
    expect(p[1]).toMatchObject({ count: 0, previews: [] });
  });
});
