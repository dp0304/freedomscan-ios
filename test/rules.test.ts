/**
 * Filing rules (§8.8.5): kept in the library, applied after a paper was read, proposed after moves by hand, tried on the
 * papers that are there and taken back, and the same with an account on a server.
 */
import { ruleConditions, NOTHING_ASKED, type RuleAsks } from "@freedomscan/core";
import type { DocumentType, Field, FilingRule } from "@freedomscan/schema";
import { initLibrary, MemoryProvider } from "@freedomscan/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moveDocument, updateDocumentMeta } from "../src/lib/library/documents.ts";
import { fileDocument } from "../src/lib/library/filing.ts";
import { ensureFolderPath } from "../src/lib/library/folder-path.ts";
import { deleteFolder, ensureChildFolder, renameFolder } from "../src/lib/library/folders.ts";
import type { DocumentRecord, FolderRecord } from "../src/lib/library/types.ts";
import { createAppI18n } from "../src/lib/i18n/index.ts";
import { offerText, ruleText } from "../src/lib/rule-words.ts";
import { exampleRules, mergeRules, noRules, parseRules, putRule, RULES_FILE, type KeptRule } from "../src/lib/rules.ts";
import { bindDocs } from "../src/native/docs.ts";
import { organizer } from "../src/native/organize.ts";
import { rules } from "../src/native/rules.ts";
import { namer, ocrOf } from "./helpers/docs.ts";
import { phone } from "./helpers/expo-files.ts";
import { folder, scan } from "./helpers/histories.ts";
import { newPhone, type Phone } from "./helpers/phone.ts";

vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("../src/native/platform.ts", () => ({ deviceName: "test" }));

let p: Phone;
let library: { repo: Phone["repo"]; files: Phone["files"] };
const bind = (walletLock = false) => rules.bind({ library, deps: p.deps, settings: { walletLock } } as never);

beforeEach(async () => {
  p = await newPhone();
  library = { repo: p.repo, files: p.files };
  bind();
});
afterEach(async () => {
  await p.quiet();
  p.docs.close();
  bindDocs(null);
});

const asks = (over: Partial<RuleAsks>): RuleAsks => ({ ...NOTHING_ASKED, ...over });
let serial = 0;
const rule = (over: Partial<RuleAsks>, more: Partial<FilingRule> = {}): FilingRule => ({ id: `r${++serial}`, name: "", order: 0, enabled: true, match: "all", conditions: ruleConditions(asks(over)), action: {}, ...more });
const receipt = (vendor: string, total = 20): { type: DocumentType; fields: Field[] } => ({
  type: "receipt",
  fields: [
    { key: "vendor", value: vendor, confidence: 0.9 },
    { key: "total", value: total, currency: "USD", confidence: 0.9 },
  ],
});
const home = async (name = "Home"): Promise<FolderRecord> => (await ensureFolderPath(p.repo, p.files, name, new Date()))!;
const receipts = () => folder(p, "finance_receipts");
const listed = async (id: string): Promise<DocumentRecord> => (await p.repo.getDocument(id))!;
const file = async () => parseRules(await p.files.readText(RULES_FILE));

describe("the file", () => {
  it("keeps what can be read of a damaged one", () => {
    const good: KeptRule = { rule: rule({ kinds: ["receipt"] }), folder: "Home", filed: 3 };
    expect(parseRules(null)).toEqual(noRules());
    expect(parseRules("{")).toEqual(noRules());
    expect(parseRules(JSON.stringify({ rules: [good, { rule: { id: "x" } }, null], moves: [{ id: 1 }], no: ["a", 2], hand: "x" }))).toMatchObject({ rules: [good], moves: [], no: ["a"], hand: [] });
  });

  it("is written with the first rule and there after a start", async () => {
    const at = await home();
    await rules.save(rule({ kinds: ["receipt"], senders: ["Costco"] }), at.path);
    expect((await file()).rules).toMatchObject([{ folder: "Home", rule: { action: { moveToFolderId: at.id } } }]);
    library = { ...library };
    bind();
    expect(rules.get()).toEqual([]);
    await rules.fresh();
    expect(rules.get()).toHaveLength(1);
  });

  it("is never written over when it can't be read", async () => {
    await rules.save(rule({ kinds: ["receipt"] }), null);
    const text = await p.files.readText(RULES_FILE);
    library = { ...library, files: Object.create(p.files, { readText: { value: async () => Promise.reject(new Error("no")) } }) as Phone["files"] };
    bind();
    await expect(rules.save(rule({ kinds: ["bill"] }), null)).rejects.toThrow();
    expect(await p.files.readText(RULES_FILE)).toBe(text);
  });
});

describe("folders", () => {
  it("follows a folder that is renamed", async () => {
    const at = await home();
    await rules.save(rule({ kinds: ["receipt"] }), at.path);
    await renameFolder(p.repo, p.files, at.id, "House");
    expect((await rules.fresh())[0]).toMatchObject({ folder: "House", rule: { enabled: true } });
  });

  it("waits when its folder was deleted, and files nothing", async () => {
    const at = await home();
    await rules.save(rule({ kinds: ["receipt"] }), at.path);
    await deleteFolder(p.repo, p.files, at.id, { moveTo: await folder(p) });
    const [k] = await rules.fresh();
    expect(k).toMatchObject({ folder: "Home", lost: true, rule: { enabled: false } });
    expect(await rules.rule(await scan(p, "R", ["a"], undefined, receipt("Costco")), "")).toBeNull();
    // A new folder, and it works again.
    const next = await home("House");
    await rules.save({ ...k!.rule, enabled: true }, next.path);
    expect(await rules.rule(await scan(p, "R2", ["b"], undefined, receipt("Costco")), "")).toMatchObject({ folder: { path: "House" } });
  });

  it("makes a folder that is not there yet with the first paper", async () => {
    await rules.save(rule({ kinds: ["receipt"], senders: ["Costco"] }), "Home/Costco");
    expect(await p.repo.findFolderByPath("Home/Costco")).toBeNull();
    const r = await rules.rule(await scan(p, "R", ["a"], undefined, receipt("COSTCO WHOLESALE")), "");
    expect(r?.folder?.path).toBe("Home/Costco");
    expect((await rules.fresh())[0]!.rule.action.moveToFolderId).toBe(r!.folder!.id);
  });
});

describe("the order", () => {
  it("puts the exception before the general case, and the way somebody drags it", async () => {
    await rules.save(rule({ kinds: ["receipt"] }, { id: "all" }), null);
    await rules.save(rule({ kinds: ["receipt"], senders: ["Uber"] }, { id: "uber" }), null);
    expect(rules.get().map((k) => k.rule.id)).toEqual(["uber", "all"]);
    await rules.sort(["all", "uber"]);
    expect(rules.get().map((k) => k.rule.id)).toEqual(["all", "uber"]);
    // A changed rule stays where it was.
    expect(putRule(rules.get(), { rule: { ...rules.get()[0]!.rule, name: "x" }, folder: null, filed: 0 }).map((k) => k.rule.id)).toEqual(["all", "uber"]);
  });

  it("gives a deleted rule back at its place", async () => {
    for (const id of ["a", "b", "c"]) await rules.save(rule({ words: [id] }, { id }), null);
    const order = rules.get().map((k) => k.rule.id);
    const gone = await rules.remove(order[1]!);
    expect(rules.get()).toHaveLength(2);
    await rules.restore(gone!);
    expect(rules.get().map((k) => k.rule.id)).toEqual(order);
  });
});

describe("a proposal", () => {
  const move = async (vendor: string, to: FolderRecord) => {
    const doc = await scan(p, `R ${++serial}`, ["a"], await receipts(), receipt(vendor));
    await moveDocument(doc.id, to, p.deps);
    return rules.moved([doc], to);
  };

  it("comes with the third paper of a shop, and is a rule with one tap", async () => {
    const at = await home();
    expect(await move("Costco", at)).toBeNull();
    expect(await move("COSTCO WHOLESALE #12", at)).toBeNull();
    const offer = await move("好市多", at);
    expect(offer).toMatchObject({ folder: "Home", papers: 3 });
    await rules.take(offer!, "Costco");
    expect(rules.get()).toMatchObject([{ folder: "Home", rule: { name: "Costco", enabled: true, action: { moveToFolderId: at.id } } }]);
    expect(await move("Costco", at)).toBeNull();
    const next = await scan(p, "R", ["a"], undefined, receipt("COSTCO"));
    expect(await rules.rule(next, "")).toMatchObject({ folder: { path: "Home" } });
  });

  it("never comes again once it was turned down", async () => {
    const at = await home();
    await move("Costco", at);
    await move("Costco", at);
    await rules.decline((await move("Costco", at))!);
    for (let i = 0; i < 6; i++) expect(await move("Costco", at)).toBeNull();
    // Another folder is another question.
    const other = await home("Office");
    await move("Costco", other);
    for (let i = 0; i < 12; i++) await move("Costco", other);
    expect((await file()).no).toHaveLength(1);
  });

  it("does not come with every paper when nobody answers", async () => {
    const at = await home();
    const shown: number[] = [];
    for (let i = 1; i <= 20; i++) if (await move("Costco", at)) shown.push(i);
    expect(shown).toEqual([3, 5, 7]);
  });

  it("does not come where the app puts such papers anyway", async () => {
    const usual = await receipts();
    for (let i = 0; i < 4; i++) expect(await move("Costco", usual)).toBeNull();
    expect((await file()).moves).toHaveLength(4);
  });

  it("says nothing about papers behind the lock, and remembers nothing of them", async () => {
    bind(true);
    const at = await home();
    for (let i = 0; i < 4; i++) {
      const doc = await scan(p, `Card ${i}`, ["a"], await folder(p, "ids"), { type: "id_card", fields: [] });
      expect(await rules.moved([doc], at)).toBeNull();
    }
    expect((await file()).moves).toEqual([]);
  });
});

describe("the words", () => {
  const en = createAppI18n("en");
  const hant = createAppI18n("zh-Hant");
  const hans = createAppI18n("zh-Hans");

  it("make a sentence of a rule", () => {
    const r = rule({ kinds: ["receipt", "invoice"], senders: ["Uber", "Bolt"], from: 50, words: ["travel"] });
    expect(ruleText(en, r)).toBe("Receipt or invoice from Uber or Bolt, 50 or more, with “travel” on it");
    expect(ruleText(en, { ...r, match: "any" })).toBe("Receipt or invoice, or from Uber or Bolt, or 50 or more, or with “travel” on it");
    expect(ruleText(hant, r)).toBe("收據或發票，商家是「Uber」或「Bolt」，金額 50 以上，寫著「travel」");
    expect(ruleText(hans, { ...r, match: "any" })).toBe("收据或发票，或商家是“Uber”或“Bolt”，或金额 50 以上，或写着“travel”");
    expect(ruleText(hant, rule({ senders: ["國泰世華銀行"], to: 1200 }))).toBe("來自「國泰世華銀行」，金額 1,200 以下");
  });

  it("ask after a move, with a space only beside Latin letters", () => {
    const costco = rule({ kinds: ["receipt"], senders: ["Costco"] });
    expect(offerText(hant, costco, "生活/住家")).toBe("已移到「住家」。以後 Costco 的收據都自動放這裡？");
    expect(offerText(hant, rule({ kinds: ["receipt"], senders: ["全聯"] }), "住家")).toBe("已移到「住家」。以後全聯的收據都自動放這裡？");
    expect(offerText(hans, rule({ senders: ["招商银行"] }), "银行")).toBe("已移到“银行”。以后招商银行的文档都自动放这里？");
    expect(offerText(en, costco, "Home")).toBe("Moved to Home. Put every receipt from Costco there from now on?");
    expect(offerText(en, rule({ kinds: ["medical_record"] }), "Health")).toBe("Moved to Health. Put all papers of this kind (medical record) there from now on?");
  });
});

describe("the papers that are there", () => {
  it("moves them with undo, and leaves those chosen by hand unticked", async () => {
    const from = await receipts();
    const at = await home();
    const office = await home("Office");
    const a = await scan(p, "A", ["a"], from, receipt("Costco"));
    const b = await scan(p, "B", ["b"], office, receipt("Costco"));
    await scan(p, "C", ["c"], from, receipt("Uber"));
    await scan(p, "D", ["d"], at, receipt("Costco"));
    const k = await rules.save(rule({ kinds: ["receipt"], senders: ["Costco"] }, { action: { addTags: ["home"] } }), at.path);
    const trials = await rules.trial(k);
    expect(trials.map((x) => [x.doc.title, x.to, x.tags, x.hand]).sort()).toEqual([
      ["A", "Home", ["home"], false],
      ["B", "Home", ["home"], true],
      ["D", null, ["home"], false],
    ]);
    const { done, undo } = await rules.apply(k.rule.id, trials.filter((x) => !x.hand));
    expect(done).toBe(2);
    expect(await listed(a.id)).toMatchObject({ folderPath: "Home", tags: ["home"] });
    expect(await listed(b.id)).toMatchObject({ folderPath: "Office", tags: [] });
    expect(rules.get()[0]!.filed).toBe(2);
    await undo();
    expect(await listed(a.id)).toMatchObject({ folderPath: from.path, tags: [], fileName: a.fileName });
    expect(rules.get()[0]!.filed).toBe(0);
  });

  it("has sorted those it moved, and gives them back as they were", async () => {
    const at = await home();
    const a = await scan(p, "A", ["a"], await receipts(), receipt("Costco"));
    await updateDocumentMeta(a.id, { needsReview: true }, p.deps);
    const k = await rules.save(rule({ senders: ["Costco"] }), at.path);
    const { undo } = await rules.apply(k.rule.id, await rules.trial(k));
    expect(await listed(a.id)).toMatchObject({ folderPath: "Home", needsReview: false });
    await undo();
    expect(await listed(a.id)).toMatchObject({ folderPath: (await receipts()).path, needsReview: true });
  });

  it("gives each paper its own file name back", async () => {
    const at = await home();
    await scan(p, "Costco", ["x"], at, receipt("Uber"));
    const a = await scan(p, "Costco", ["a"], await receipts(), receipt("Costco"));
    const k = await rules.save(rule({ senders: ["Costco"] }), at.path);
    const { undo } = await rules.apply(k.rule.id, await rules.trial(k));
    expect((await listed(a.id)).fileName).not.toBe(a.fileName);
    await undo();
    expect((await listed(a.id)).fileName).toBe(a.fileName);
  });

  it("does not take the papers it has filed itself for somebody's choice when it gets another folder", async () => {
    const at = await home();
    const a = await scan(p, "A", ["a"], await receipts(), receipt("Costco"));
    const k = await rules.save(rule({ senders: ["Costco"] }), at.path);
    await rules.apply(k.rule.id, await rules.trial(k));
    const office = await home("Office");
    const changed = await rules.save(k.rule, office.path);
    const trials = await rules.trial(changed);
    expect(trials).toMatchObject([{ to: "Office", hand: false }]);
    expect((await rules.fits()).get(k.rule.id)).toEqual({ fits: 1, open: 1 });
    const { undo } = await rules.apply(k.rule.id, trials);
    await undo();
    expect(await listed(a.id)).toMatchObject({ folderPath: "Home" });
    expect(await rules.trial(changed)).toMatchObject([{ hand: false }]);
    // Moved by somebody it is a choice, back there, too.
    await moveDocument(a.id, office, p.deps);
    await rules.moved([a], office);
    await moveDocument(a.id, at, p.deps);
    await rules.moved([a], at);
    expect(await rules.trial(changed)).toMatchObject([{ hand: true }]);
  });

  it("leaves a paper alone that somebody put where the app would have put it", async () => {
    const at = await home();
    const usual = await receipts();
    const a = await scan(p, "A", ["a"], at, receipt("Costco"));
    await moveDocument(a.id, usual, p.deps);
    await rules.moved([a], usual);
    const k = await rules.save(rule({ senders: ["Costco"] }), at.path);
    expect(await rules.trial(k)).toMatchObject([{ hand: true }]);
    // Whoever ticks it nevertheless, and takes that back, has it as it was.
    const { undo } = await rules.apply(k.rule.id, await rules.trial(k));
    await undo();
    expect(await rules.trial(k)).toMatchObject([{ hand: true }]);
  });

  it("says when a rule above takes the papers first", async () => {
    await scan(p, "A", ["a"], await receipts(), receipt("Costco"));
    await rules.save(rule({ kinds: ["receipt"], senders: ["Costco"] }, { id: "costco" }), (await home()).path);
    await rules.save(rule({ kinds: ["receipt"] }, { id: "all" }), (await home("Office")).path);
    expect(Object.fromEntries(await rules.fits())).toEqual({ costco: { fits: 1, open: 1 }, all: { fits: 0, open: 0, above: 1 } });
    await rules.sort(["all", "costco"]);
    expect(Object.fromEntries(await rules.fits())).toEqual({ all: { fits: 1, open: 1 }, costco: { fits: 0, open: 0, above: 1 } });
  });

  it("tries a rule that was just made at the place it got, below those that say more", async () => {
    for (const name of ["IKEA", "Costco", "Uber"]) await scan(p, name, [name], await receipts(), receipt(name));
    for (const name of ["IKEA", "Costco"]) await rules.save(rule({ kinds: ["receipt"], senders: [name] }), (await home()).path);
    const all = await rules.save(rule({ kinds: ["receipt"] }), (await home("Office")).path);
    expect((await rules.trial(all)).map((x) => x.doc.title)).toEqual(["Uber"]);
  });

  it("counts and shows nothing that lies behind the lock", async () => {
    const at = await home();
    await scan(p, "Passport", ["a"], await folder(p, "ids"), { type: "passport", fields: [{ key: "name", value: "Ada", confidence: 0.9 }] });
    const k = await rules.save(rule({ kinds: ["passport"] }), at.path);
    expect(await rules.trial(k)).toHaveLength(1);
    bind(true);
    expect(await rules.trial(k)).toEqual([]);
    expect(await rules.papers([])).toEqual([]);
  });

  it("finds the papers a word stands on, not only those named after it", async () => {
    const at = await home();
    const a = await scan(p, "A", ["TRAVEL"], await receipts(), receipt("Uber"));
    await scan(p, "B", ["b"], await receipts(), receipt("Uber"));
    await p.quiet();
    await vi.waitFor(async () => expect((await p.repo.searchDocuments({ terms: ["travel"], limit: 10 })).map((d) => d.id)).toEqual([a.id]));
    expect((await rules.trial(await rules.save(rule({ words: ["travel"] }), at.path))).map((x) => x.doc.id)).toEqual([a.id]);
  });
});

describe("examples for somebody without rules", () => {
  it("are made from what was sorted by hand, and from the shop with the most papers", async () => {
    const at = await home();
    for (let i = 0; i < 2; i++) await scan(p, `C${i}`, ["a"], at, receipt("Costco"));
    for (let i = 0; i < 4; i++) await scan(p, `U${i}`, ["a"], await receipts(), receipt("Uber"));
    await scan(p, "One", ["a"], await receipts(), receipt("Starbucks"));
    const examples = exampleRules(await rules.papers([]), await p.repo.listFolders(), [], []);
    expect(examples.map((e) => [e.folder, e.papers, e.fresh ?? false])).toEqual([
      ["Home", 2, false],
      [`${(await receipts()).path}/Uber`, 4, true],
    ]);
    // What was turned down once is no example either.
    expect(exampleRules(await rules.papers([]), await p.repo.listFolders(), [], examples.map((e) => e.key))).toEqual([]);
  });
});

describe("after a paper was read", () => {
  const RECEIPT = "COSTCO WHOLESALE\n2026-12-24 18:02\nMILK 5.00\nSUBTOTAL 18.00\nTAX 2.00\nTOTAL $20.00\nVISA ****1234";
  const read = async (chosen: Partial<Record<"title" | "folder" | "type", boolean>> = {}, in_?: FolderRecord): Promise<DocumentRecord> => {
    const doc = await scan(p, "2026-12-24 Document", ["one"], in_ ?? (await folder(p)));
    bindDocs(Object.create(p.docs, { pageText: { value: async () => ocrOf(RECEIPT) } }) as Phone["docs"]);
    const stop = organizer.start({ library, deps: p.deps, locale: "en", region: "intl-us", namer, refresh: () => undefined, syncReminders: async () => undefined } as never);
    await organizer.add(doc.id, { mode: "document", title: false, folder: false, type: false, ...chosen });
    await vi.waitFor(() => expect(organizer.pending(doc.id)).toBe(false), 5000);
    stop();
    return listed(doc.id);
  };

  it("goes where the rule says and not into the folder of its kind, with the tags, and the note names the rule", async () => {
    const at = await home();
    const k = await rules.save(rule({ kinds: ["receipt", "invoice"], senders: ["好市多"] }, { action: { addTags: ["shopping"] } }), at.path);
    const doc = await read();
    expect(doc).toMatchObject({ folderPath: "Home", tags: ["shopping"] });
    expect(organizer.result(doc.id)).toMatchObject({ rule: k.rule.id, folderPath: "Home" });
    await vi.waitFor(() => expect(rules.get()[0]!.filed).toBe(1));
  });

  it("is no longer one to sort, unless it may be another kind of paper than the rule means", async () => {
    const at = await home();
    const file = async (sure: boolean) => {
      const reading = { meta: { type: "receipt" as const, fields: [], sensitivity: "normal" as const }, name: "Costco", folder: receipts, review: () => true, rule: async () => ({ folder: at, tags: [], sure }) };
      return fileDocument((await scan(p, `N ${++serial}`, ["a"])).id, () => ({ title: false, folder: false, type: false }), reading, p.deps);
    };
    expect(await file(true)).toMatchObject({ folderPath: "Home", needsReview: false });
    expect(await file(false)).toMatchObject({ folderPath: "Home", needsReview: true });
  });

  it("stays in the folder somebody chose", async () => {
    await rules.save(rule({ senders: ["Costco"] }), (await home()).path);
    const chosen = await home("Office");
    const doc = await read({ folder: true }, chosen);
    expect(doc.folderPath).toBe("Office");
    expect(organizer.result(doc.id)?.rule).toBeUndefined();
    expect(rules.get()[0]!.filed).toBe(0);
  });

  it("takes the folder of its kind when the rule is switched off", async () => {
    const k = await rules.save(rule({ senders: ["Costco"] }), (await home()).path);
    await rules.turn(k.rule.id, false);
    expect((await read()).folderPath).not.toBe("Home");
  });
});

describe("with an account on a server", () => {
  /** A server that keeps rules and folders, and knows folders by ids of its own. */
  const server = (over: { rules?: FilingRule[]; folders?: { id: string; path: string }[] } = {}) => {
    const s = { rules: over.rules ?? [], folders: over.folders ?? [], calls: [] as string[] };
    const fetch = async (url: string, init: { method: string; body?: string }) => {
      const path = new URL(url).pathname;
      s.calls.push(`${init.method} ${path}`);
      let out: unknown = {};
      if (path === "/v1/rules" && init.method === "GET") out = s.rules;
      else if (path === "/v1/folders" && init.method === "GET") out = s.folders;
      else if (path === "/v1/folders") {
        const { name, parentId } = JSON.parse(init.body!) as { name: string; parentId: string | null };
        const parent = s.folders.find((f) => f.id === parentId);
        const f = { id: `s${s.folders.length + 1}`, path: parent ? `${parent.path}/${name}` : name };
        s.folders.push(f);
        out = f;
      } else if (path === "/v1/rules") out = s.rules = JSON.parse(init.body!) as FilingRule[];
      return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(out) };
    };
    return Object.assign(s, { at: { target: "t1", baseUrl: "https://example.org", token: "x", fetch: fetch as never } });
  };

  it("brings the rules of both sides together, each with its own folder ids", async () => {
    const at = await home();
    await rules.save(rule({ senders: ["Costco"] }, { id: "mine" }), at.path);
    const s = server({ folders: [{ id: "s1", path: "home" }, { id: "s2", path: "Work" }], rules: [rule({ senders: ["Uber"] }, { id: "theirs", action: { moveToFolderId: "s2" } })] });
    await rules.exchange(s.at);
    expect(rules.get().map((k) => [k.rule.id, k.folder]).sort()).toEqual([["mine", "Home"], ["theirs", "Work"]]);
    expect(s.rules.map((r) => [r.id, r.action.moveToFolderId]).sort()).toEqual([["mine", "s1"], ["theirs", "s2"]]);
    // Nothing new: nothing is sent.
    s.calls.length = 0;
    await rules.exchange(s.at);
    expect(s.calls.filter((c) => !c.startsWith("GET"))).toEqual([]);
  });

  it("takes a deletion over to the other side, in both directions", async () => {
    await rules.save(rule({ senders: ["Costco"] }, { id: "a" }), null);
    await rules.save(rule({ senders: ["Uber"] }, { id: "b" }), null);
    const s = server();
    await rules.exchange(s.at);
    expect(s.rules).toHaveLength(2);
    await rules.remove("a");
    await rules.exchange(s.at);
    expect(s.rules.map((r) => r.id)).toEqual(["b"]);
    s.rules = [];
    await rules.exchange(s.at);
    expect(rules.get()).toEqual([]);
  });

  it("makes the folder on the server that is only on the phone, and leaves the rules of others there alone", async () => {
    const at = await ensureChildFolder(p.repo, p.files, await home(), "Shops");
    await rules.save(rule({ senders: ["Costco"] }, { id: "mine" }), at.path);
    const foreign = rule({ senders: ["Uber"] }, { id: "foreign", action: { moveToFolderId: "not-shared-with-me" } });
    const s = server({ rules: [foreign] });
    await rules.exchange(s.at);
    expect(s.folders.map((f) => f.path)).toEqual(["Home", "Home/Shops"]);
    expect(s.rules.map((r) => r.id)).toEqual(["mine", "foreign"]);
    expect(s.rules[1]!.action).toEqual(foreign.action);
    expect(rules.get().map((k) => k.rule.id)).toEqual(["mine"]);
  });

  describe("a rule whose folder was deleted", () => {
    /** On both sides, filing into "Home". */
    const both = async (more: Partial<FilingRule["action"]> = {}) => {
      const at = await home();
      await rules.save(rule({ senders: ["Costco"] }, { id: "a", action: more }), at.path);
      const s = server({ folders: [{ id: "s1", path: "Home" }] });
      await rules.exchange(s.at);
      expect(s.rules).toMatchObject([{ id: "a", enabled: true, action: { moveToFolderId: "s1" } }]);
      return { s, at };
    };

    it("waits here, too, when that was done in the browser, and works everywhere with another one", async () => {
      const { s } = await both();
      s.folders.length = 0;
      s.rules = [{ ...s.rules[0]!, action: {}, enabled: false }];
      await rules.exchange(s.at);
      expect(rules.get()).toMatchObject([{ folder: null, lost: true, rule: { id: "a", enabled: false } }]);
      s.calls.length = 0;
      await rules.exchange(s.at);
      expect(s.calls.filter((c) => !c.startsWith("GET"))).toEqual([]);

      await rules.save({ ...rules.get()[0]!.rule, enabled: true }, (await home("House")).path);
      await rules.exchange(s.at);
      expect(rules.get()[0]!.lost).toBeUndefined();
      expect(s.folders.map((f) => f.path)).toEqual(["House"]);
      expect(s.rules).toMatchObject([{ id: "a", enabled: true, action: { moveToFolderId: s.folders[0]!.id } }]);
    });

    it("stays on the server when that was done here: nobody has deleted the rule", async () => {
      const { s, at } = await both();
      await deleteFolder(p.repo, p.files, at.id, { moveTo: await folder(p) });
      await rules.fresh();
      await rules.exchange(s.at);
      expect(s.rules).toMatchObject([{ id: "a", enabled: false }]);
      expect(s.rules[0]!.action).toEqual({});
      expect(rules.get()).toMatchObject([{ lost: true, rule: { id: "a" } }]);
    });

    it("waits as well where the server still names the folder that nobody can reach any more", async () => {
      // A server from before 25 December does after every deletion, a new one when somebody has left a family.
      const { s } = await both();
      s.folders.length = 0;
      await rules.exchange(s.at);
      expect(rules.get()).toMatchObject([{ folder: null, lost: true, rule: { id: "a", enabled: false } }]);
      // One this phone never saw is about somebody else's folder, and stays what it is.
      s.rules.push(rule({ senders: ["Uber"] }, { id: "foreign", action: { moveToFolderId: "not-shared-with-me" } }));
      await rules.exchange(s.at);
      expect(rules.get().map((k) => k.rule.id)).toEqual(["a"]);
    });

    it("goes on giving its tags", async () => {
      const { s } = await both({ addTags: ["food"] });
      s.folders.length = 0;
      s.rules = [{ ...s.rules[0]!, action: { addTags: ["food"] } }];
      await rules.exchange(s.at);
      expect(rules.get()).toMatchObject([{ folder: null, rule: { enabled: true, action: { addTags: ["food"] } } }]);
      expect(rules.get()[0]!.lost).toBeUndefined();
    });

    it("is known as one that came from the server before the app knew of such rules", async () => {
      await folder(p);
      await p.files.write(RULES_FILE, JSON.stringify({ ...noRules(), rules: [{ rule: rule({ senders: ["Costco"] }, { id: "a" }), folder: null, filed: 2 }] }));
      library = { ...library };
      bind();
      expect(await rules.fresh()).toMatchObject([{ folder: null, lost: true, filed: 2, rule: { id: "a", enabled: false } }]);
    });
  });

  it("keeps both changes when each side changed something else of a rule", () => {
    const base = rule({ senders: ["Costco"] }, { id: "r", name: "Costco", action: { moveToFolderId: "Home" } });
    const mine = { ...base, enabled: false };
    const theirs = { ...base, action: { moveToFolderId: "Office" } };
    expect(mergeRules([base], [mine], [theirs])).toMatchObject([{ enabled: false, action: { moveToFolderId: "Office" } }]);
    // Deleted there, changed here since: it stays.
    expect(mergeRules([base], [mine], [])).toMatchObject([{ id: "r", enabled: false }]);
    expect(mergeRules([base], [base], [])).toEqual([]);
  });
});

describe("with a place that only keeps files", () => {
  const ROOT = "/Freedomscan";
  const FILE = `${ROOT}/${RULES_FILE}`;
  /** With the library's folder in it, as the first pass makes it. */
  const place = async () => {
    const d = new MemoryProvider({ stableIds: false });
    await initLibrary(d, ROOT, "en");
    return d;
  };
  const said = async (d: MemoryProvider) => (JSON.parse(new TextDecoder().decode(await d.read(FILE))) as { rules: { rule: FilingRule; folder: string | null }[] }).rules.map((k) => [k.rule.id, k.folder]);

  it("keeps the rules beside the documents, and a new phone has them from there", async () => {
    const d = await place();
    await rules.save(rule({ kinds: ["receipt"], senders: ["Costco"] }, { id: "a", action: { addTags: ["food"] } }), (await home()).path);
    await rules.exchangeFile("w1", ROOT, d);
    expect(await said(d)).toEqual([["a", "Home"]]);
    // Nothing of the one phone: neither its folder ids nor its papers.
    expect(new TextDecoder().decode(await d.read(FILE))).not.toMatch(/moveToFolderId|"(hand|ruled|moves)":[^,]*[a-z0-9]/i);

    const q = await newPhone();
    try {
      rules.bind({ library: { repo: q.repo, files: q.files }, deps: q.deps, settings: { walletLock: false } } as never);
      await rules.exchangeFile("w2", ROOT, d);
      expect(rules.get()).toMatchObject([{ folder: "Home", rule: { id: "a", action: { addTags: ["food"] } } }]);
      // Changed there, the first phone hears of it.
      await rules.turn("a", false);
      await rules.exchangeFile("w2", ROOT, d);
      await q.quiet();
      q.docs.close();
    } finally {
      phone.disk = p.disk;
      bind();
    }
    await rules.exchangeFile("w1", ROOT, d);
    expect(rules.get()).toMatchObject([{ folder: "Home", rule: { id: "a", enabled: false } }]);
  });

  it("tells the other phones that a rule has lost its folder", async () => {
    const d = await place();
    const at = await home();
    await rules.save(rule({ senders: ["Costco"] }, { id: "a" }), at.path);
    await rules.exchangeFile("w1", ROOT, d);
    await deleteFolder(p.repo, p.files, at.id, { moveTo: await folder(p) });
    await rules.fresh();
    await rules.exchangeFile("w1", ROOT, d);
    expect(await said(d)).toEqual([["a", null]]);
    const q = await newPhone();
    try {
      rules.bind({ library: { repo: q.repo, files: q.files }, deps: q.deps, settings: { walletLock: false } } as never);
      await rules.exchangeFile("w2", ROOT, d);
      expect(rules.get()).toMatchObject([{ folder: null, lost: true, rule: { id: "a", enabled: false } }]);
      await q.quiet();
      q.docs.close();
    } finally {
      phone.disk = p.disk;
      bind();
    }
  });

  it("takes a deletion along, and reads nothing twice", async () => {
    const d = await place();
    await rules.save(rule({ senders: ["Costco"] }, { id: "a" }), null);
    await rules.save(rule({ senders: ["Uber"] }, { id: "b" }), null);
    await rules.exchangeFile("w1", ROOT, d);
    const before = d.requests.length;
    await rules.exchangeFile("w1", ROOT, d);
    expect(d.requests.slice(before).map((r) => r.op)).toEqual(["stat"]);
    await rules.remove("a");
    await rules.exchangeFile("w1", ROOT, d);
    expect((await said(d)).map(([id]) => id)).toEqual(["b"]);
  });

  it("makes nothing where the library is missing: an empty one would look as if everything had been deleted", async () => {
    const d = new MemoryProvider();
    await rules.save(rule({ senders: ["Costco"] }), null);
    await rules.exchangeFile("w1", ROOT, d);
    expect(d.entries()).toEqual([]);
  });

  it("loses no rule when the file there is damaged or gone", async () => {
    const d = await place();
    await rules.save(rule({ senders: ["Costco"] }, { id: "a" }), null);
    await rules.exchangeFile("w1", ROOT, d);
    await d.write(FILE, new TextEncoder().encode('{"v":1,"rul'));
    await rules.exchangeFile("w1", ROOT, d);
    expect([rules.get().length, await said(d)]).toEqual([1, [["a", null]]]);
    await d.remove(FILE);
    await rules.exchangeFile("w1", ROOT, d);
    expect([rules.get().length, await said(d)]).toEqual([1, [["a", null]]]);
  });
});
