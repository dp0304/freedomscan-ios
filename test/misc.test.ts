import { describe, expect, it } from "vitest";
import { flawOf, mayFire, modeSpec, stillTip, wayTo } from "../src/lib/camera.ts";
import { docStatusOf } from "../src/lib/doc-status.ts";
import { backupOptions, loadRegionProfile, resolveRegionCode, storageOptions } from "../src/lib/region.ts";
import { defaultSettings, lockAsker, parseSettings, shouldLock } from "../src/lib/settings.ts";
import { SessionStore, type SessionPage } from "../src/lib/session.ts";
import { APP_CATALOG } from "../src/lib/i18n/app-catalog.ts";
import { createAppI18n } from "../src/lib/i18n/index.ts";
import { dayOf, isoDateTimeLocal } from "../src/lib/time.ts";
import { ALL_TOOLS, docRoute, findTools, tool, TOOL_IDS, type ToolId, toolWords } from "../src/lib/tools.ts";

describe("region", () => {
  it("resolves EXPO_PUBLIC_REGION and lists storage per platform", () => {
    expect(resolveRegionCode(undefined)).toBe("intl-us");
    expect(resolveRegionCode("cn")).toBe("cn");
    expect(resolveRegionCode("bogus")).toBe("intl-us");
    const cn = loadRegionProfile("cn");
    expect(cn.legal.consentBeforeAnything).toBe(true);
    const android = storageOptions(loadRegionProfile("intl-us"), "android");
    expect(android.main.map((s) => s.kind)).not.toContain("icloud_drive");
    expect(storageOptions(loadRegionProfile("intl-us"), "ios").main.map((s) => s.kind)).toContain("icloud_drive");
  });
});

describe("places to connect", () => {
  const kinds = (region: "intl-us" | "intl-eu" | "cn") => backupOptions(loadRegionProfile(region)).map((s) => s.kind);
  it("Google Drive comes first, and every other place is still there", () => {
    for (const region of ["intl-us", "intl-eu"] as const) expect(kinds(region)).toEqual(["google_drive", "webdav", "s3", "self_hosted"]);
  });
  it("the China edition is as it was", () => {
    expect(kinds("cn")).toEqual(["jianguoyun", "webdav", "self_hosted"]);
  });
});

describe("camera helpers", () => {
  it("mode specs", () => {
    expect(modeSpec("id_card").sides).toEqual(["front", "back"]);
    expect(modeSpec("receipt").defaultFilter).toBe("auto");
    expect(modeSpec("id_photo").guide).toBe("portrait");
  });

  it("says why a photo should be taken again", () => {
    expect(flawOf({ hints: ["blurry", "finger"], glareRatio: 0 }, "document")).toBe("blurry");
    expect(flawOf({ hints: ["glare"], glareRatio: 0.03 }, "id_card")).toBe("glare");
    expect(flawOf({ hints: ["glare", "blurry"], glareRatio: 0.03 }, "receipt")).toBe("both");
    // Dim light and fingers are repaired, a glint in a corner hides nothing, and whiteboards always shine.
    expect(flawOf({ hints: ["too_dark", "finger", "glare"], glareRatio: 0.004 }, "document")).toBeNull();
    expect(flawOf({ hints: ["glare"], glareRatio: 0.03 }, "whiteboard")).toBeNull();
    expect(flawOf(null, "document")).toBeNull();
  });
});

describe("settings & app lock", () => {
  it("parses tolerantly and never skips CN consent", () => {
    expect(parseSettings("garbage", false)).toEqual(defaultSettings(false));
    const s = parseSettings({ theme: "dark", appLock: { enabled: true, timeoutSec: 60 }, locale: "xx" }, false);
    expect(s.theme).toBe("dark");
    expect(s.appLock).toEqual({ enabled: true, timeoutSec: 60 });
    expect(s.locale).toBe("system");
    const intl = defaultSettings(false);
    const cn = parseSettings({ ...intl, onboarding: { ...intl.onboarding, step: "done", consent: "not_required" } }, true);
    expect(cn.onboarding.step).toBe("consent");
  });

  it("remembers the documents layout (grid by default)", () => {
    expect(defaultSettings(false).documentsView).toBe("grid");
    expect(parseSettings({ documentsView: "list" }, false).documentsView).toBe("list");
    expect(parseSettings({ documentsView: "table" }, false).documentsView).toBe("grid");
  });

  it("locks after the timeout in the background", () => {
    const lock = { enabled: true, timeoutSec: 60 };
    expect(shouldLock(lock, { backgroundedAt: null, now: 0, unlocked: false })).toBe(true);
    expect(shouldLock(lock, { backgroundedAt: 0, now: 30_000, unlocked: true })).toBe(false);
    expect(shouldLock(lock, { backgroundedAt: 0, now: 61_000, unlocked: true })).toBe(true);
    // The clock was set back meanwhile.
    expect(shouldLock(lock, { backgroundedAt: 5_000_000, now: 1_000_000, unlocked: true })).toBe(true);
    expect(shouldLock({ enabled: false, timeoutSec: 0 }, { backgroundedAt: 0, now: 1e9, unlocked: false })).toBe(false);
  });

  it("asks by itself once each time somebody comes to the locked app", async () => {
    let asked = 0;
    let answer = () => {};
    const lock = lockAsker(() => (asked++, new Promise((done) => (answer = done))));
    lock.front();
    expect(asked).toBe(1);
    // The question is a screen of the system: the app goes away for it, and comes back when it is cancelled.
    lock.away();
    lock.front();
    answer();
    await new Promise((r) => setTimeout(r));
    lock.front();
    expect(asked).toBe(1);
    // Somebody left the app, and opens it again.
    lock.away();
    lock.front();
    expect(asked).toBe(2);
  });
});

describe("capture session store & tools", () => {
  it("adds, moves and removes pages", () => {
    const store = new SessionStore();
    let calls = 0;
    store.subscribe(() => calls++);
    store.start({ id: "s", mode: "document", purpose: "library", source: "camera", startedAt: "now" });
    const p = (id: string) => ({ id, status: "ready" }) as SessionPage;
    store.addPage(p("a"));
    store.addPage(p("b"));
    store.addPage(p("c"));
    store.movePage("c", -5);
    expect(store.get()?.pages.map((x) => x.id)).toEqual(["c", "a", "b"]);
    store.removePage("a");
    expect(store.get()?.pages.map((x) => x.id)).toEqual(["c", "b"]);
    expect(calls).toBe(6);
  });

  it("every tool has a name, a description and somewhere to go", () => {
    for (const id of TOOL_IDS) {
      for (const k of [`tool2.${id}`, `tool2.${id}.d`, ...(id === "all" ? [] : [`act.${id}`])]) expect(k in APP_CATALOG, k).toBe(true);
      // A tool that asks for a page must know what to do with it.
      if (tool(id).open.kind === "source") expect(docRoute(id, "d1"), id).toMatch(/^\/doc(ument)?\/d1/);
    }
  });

  it("the full list shows every tool once", () => {
    const listed = ALL_TOOLS.flatMap((g) => g.tools);
    expect(new Set(listed).size).toBe(listed.length);
    const hidden = TOOL_IDS.filter((id) => !listed.includes(id));
    // "all" is the list itself.
    expect(hidden).toEqual(["all"]);
  });

  describe("finds tools", () => {
    const words = (locale: "en" | "zh-Hant" | "zh-Hans") => {
      const i18n = createAppI18n(locale);
      return (id: ToolId) => toolWords(id, i18n);
    };
    const [en, hant, hans] = [words("en"), words("zh-Hant"), words("zh-Hans")];

    it("by name and by extra words", () => {
      expect(findTools("馬賽克", hant)).toEqual(["redact"]);
      expect(findTools("轉 word", hant)[0]).toBe("word");
      expect(findTools("身分證", hant)[0]).toBe("id_card");
      expect(findTools("  ", hant)).toEqual([]);
      // Written in the other script or in full width.
      expect(findTools("证件", hant)).toEqual(findTools("證件", hant));
      expect(findTools("水印", hant)).toContain("watermark");
      expect(findTools("ＷＯＲＤ", hant)[0]).toBe("word");
      // In English a word is found from its start: "id" is not in "grid".
      expect(findTools("id", en)).toContain("id_card");
      expect(findTools("id", en)).not.toContain("collage");
    });

    it("every one by its own name and in plain words, in every language, among the first three", () => {
      for (const w of [en, hant, hans])
        for (const id of TOOL_IDS)
          if (id !== "all") for (const said of w(id).slice(0, 2)) expect(findTools(said, w).slice(0, 3), `${id}: ${said}`).toContain(id);
    });

    it("a slip from the till leads to the scan and to the table of invoices", () => {
      for (const [q, w] of [["小票", hans], ["小票", hant], ["收據", hant], ["收据", hans], ["receipt", en], ["receipts", en]] as const) {
        const found = findTools(q, w).slice(0, 3);
        expect(found, q).toContain("invoice");
        if (q !== "receipts") expect(found, q).toContain("receipt");
      }
    });

    it("the way people talk", () => {
      const said: [string, ToolId][] = [
        ["签字", "sign"], ["發不出去", "compress"], ["发不出去", "compress"], ["太大", "compress"], ["抄下来", "text"], ["扫一扫", "qr_scan"], ["看不懂", "translate"],
        ["合在一起", "merge"], ["换手机", "backup"], ["过期", "remind"], ["上鎖", "encrypt"], ["锁起来", "encrypt"], ["遮住", "redact"], ["不会做", "solve"], ["橡皮擦", "no_handwriting"],
        ["怎么把图片变成 PDF", "pdf"], ["我想把文件压小一点", "compress"], ["帮我翻译一下", "translate"], ["去掉手写的字", "no_handwriting"], ["給合約簽名", "sign"],
      ];
      for (const [q, id] of said) for (const w of [hant, hans]) expect(findTools(q, w).slice(0, 3), q).toContain(id);
      const english: [string, ToolId][] = [["too big", "compress"], ["how do I make a file smaller", "compress"], ["remove handwriting", "no_handwriting"], ["turn a picture into a pdf", "pdf"], ["sign a contract", "sign"], ["new phone", "backup"]];
      for (const [q, id] of english) expect(findTools(q, en).slice(0, 3), q).toContain(id);
    });

    it("none where nothing fits", () => {
      for (const q of ["王小明", "台積電", "龘"]) expect(findTools(q, hant), q).toEqual([]);
      expect(findTools("costco", en)).toEqual([]);
    });
  });
});

describe("document status (lists and grids)", () => {
  it("shows the most urgent status only", () => {
    const doc = { needsReview: true, fileStatus: "pending_pdf" as const };
    expect(docStatusOf(doc, "conflict")).toEqual({ kind: "sync", state: "conflict" });
    expect(docStatusOf(doc, "failed")).toEqual({ kind: "sync", state: "failed" });
    expect(docStatusOf(doc, "syncing")).toEqual({ kind: "toSort" });
    expect(docStatusOf({ needsReview: false, fileStatus: "pending_pdf" }, "offline")).toEqual({ kind: "pendingPdf" });
    expect(docStatusOf({ needsReview: false, fileStatus: "ready" }, "local")).toEqual({ kind: "sync", state: "local" });
    expect(docStatusOf({ needsReview: false, fileStatus: "ready" }, "synced")).toBeNull();
    expect(docStatusOf({ needsReview: false, fileStatus: "ready" }, null)).toBeNull();
  });
});

describe("what the camera says while the page lies still", () => {
  it("after the front of a card: turn it over, not the next page", () => {
    expect(stillTip({ auto: true, taken: true, sides: 2, done: 1 })).toBe("ca.h.turn");
    expect(stillTip({ auto: false, taken: true, sides: 2, done: 1 })).toBe("ca.h.turn");
    // Turned over: another picture in view.
    expect(stillTip({ auto: true, taken: false, sides: 2, done: 1 })).toBe("ca.h.ready");
    expect(stillTip({ auto: true, taken: false, sides: 2, done: 0 })).toBe("ca.h.ready");
  });
  it("the button, after a shot that failed: the finder won't try this page again", () => {
    expect(stillTip({ auto: true, taken: false, missed: true, sides: null, done: 3 })).toBe("ca.h.tap");
    expect(stillTip({ auto: true, taken: false, missed: true, sides: 2, done: 1 })).toBe("ca.h.tap");
    // Pressed: that one is in the scan.
    expect(stillTip({ auto: true, taken: true, missed: true, sides: null, done: 4 })).toBe("ca.h.next");
  });
  it("counts down only when the shot will be taken: the finder gives the word once", () => {
    const ok = { auto: true, ready: true, focused: true, busy: false, covered: false };
    expect(mayFire(ok)).toBe(true);
    // Opened over a page that lies there already: it is found before the camera says that it is ready.
    expect(mayFire({ ...ok, ready: false })).toBe(false);
    for (const no of [{ auto: false }, { focused: false }, { busy: true }, { covered: true }]) expect(mayFire({ ...ok, ...no })).toBe(false);
  });
  it("pages: the next one, and the button when nothing is taken by itself", () => {
    expect(stillTip({ auto: true, taken: true, sides: null, done: 1 })).toBe("ca.h.next");
    expect(stillTip({ auto: true, taken: false, sides: null, done: 0 })).toBe("ca.h.ready");
    expect(stillTip({ auto: false, taken: false, sides: null, done: 3 })).toBe("ca.h.tap");
  });
});

describe("which way to move the phone", () => {
  const page = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  it("one side cut off, room on the other: that way; else further away", () => {
    expect(wayTo(page(-0.08, 0.2, 0.7, 0.8))).toBe("go_left");
    expect(wayTo(page(0.3, 0.2, 1.05, 0.8))).toBe("go_right");
    expect(wayTo(page(0.2, -0.05, 0.8, 0.7))).toBe("go_up");
    expect(wayTo(page(0.2, 0.3, 0.8, 1.1))).toBe("go_down");
    // Mostly the finder ends the page at the edge of the picture.
    expect(wayTo(page(0, 0.2, 0.7, 0.8))).toBe("go_left");
    expect(wayTo(page(0.2, 0.3, 0.8, 0.995))).toBe("go_down");
    // Two sides that meet: the one that is missing more comes first, else the one with more room behind it.
    expect(wayTo(page(-0.03, 0.3, 0.7, 1.1))).toBe("go_down");
    expect(wayTo(page(0, 0.2, 0.7, 1))).toBe("go_left");
    // It doesn't fit at all, or would be cut off on the other side.
    expect(wayTo(page(-0.05, 0.1, 1.04, 0.9))).toBeNull();
    expect(wayTo(page(-0.05, 0.1, 0.96, 0.9))).toBeNull();
    // Nothing is missing, or nothing is there.
    expect(wayTo(page(0.1, 0.1, 0.9, 0.9))).toBeNull();
    expect(wayTo(null)).toBeNull();
  });
});

describe("the day of a moment", () => {
  it("is the one it was here, also shortly after midnight", () => {
    const late = new Date(2026, 11, 24, 2, 43);
    expect(dayOf(late.toISOString())).toBe("2026-12-24");
    expect(dayOf(isoDateTimeLocal(late))).toBe("2026-12-24");
    // Written somewhere else: the day it was there.
    expect(dayOf("2026-12-21T23:22:05-08:00")).toBe("2026-12-21");
    expect(dayOf("2026-12-21")).toBe("2026-12-21");
    expect(createAppI18n("zh-Hant").date(late.toISOString())).toBe("2026年12月24日");
  });
});
