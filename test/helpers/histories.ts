/** Random days in the life of a library: what somebody does with their documents, chosen by dice that fall the same way for the same seed. */
import type { Layer } from "@freedomscan/studio";
import { moveDocument, moveToTrash, renameDocument, restoreFromTrash, updateDocumentMeta } from "../../src/lib/library/documents.ts";
import { deleteFolder, ensureChildFolder, ensureFolder, renameFolder } from "../../src/lib/library/folders.ts";
import type { DocumentRecord, FolderRecord, ListedDocument } from "../../src/lib/library/types.ts";
import { namer, ocrOf } from "./docs.ts";
import { meta } from "./fixtures.ts";
import type { Phone } from "./phone.ts";

export type Dice = (n: number) => number;
export function dice(seed: number): Dice {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

/** Names that differ only in capitals or accents, or have signs of their own. */
const TITLES = ["Lease", "lease", "LEASE", "Résumé", "Resume", "租约", "Trip 🏝️"];
export const black: Layer = { id: "black", kind: "shape", shape: "redact", stroke: null, strokeWidth: 0, fill: "#000000", cx: 500, cy: 350, w: 1000, h: 700, rotation: 0 };

let serial = 0;
export const folder = (p: Phone, key: "inbox" | "finance_receipts" | "ids" = "inbox"): Promise<FolderRecord> => ensureFolder(p.repo, p.files, key, namer, { year: 2026 });
export async function scan(p: Phone, title: string, pages: string[], in_?: FolderRecord, more: Parameters<typeof meta>[0] = {}): Promise<DocumentRecord> {
  const id = `01JTOGE${String(++serial).padStart(19, "0")}`;
  const { record } = await p.docs.create({
    meta: meta({ id, title, ...more }),
    fileName: title,
    folder: in_ ?? (await folder(p)),
    pages: pages.map((n) => p.page(n, { ocr: ocrOf(`WORDS ${n}`), photo: { uri: p.engine.put(`photo of ${n}`), width: 1000, height: 1414 } })),
    needsReview: false,
    mode: "document",
  });
  return record;
}
export const keysOf = async (p: Phone, id: string): Promise<string[]> => (await p.docs.state(id)).pages.map((x) => x.key);

const ACTS = ["new", "rename", "move", "move", "trash", "back", "turn", "order", "black", "pages", "pages", "copy", "merge", "twice", "folder", "newFolder", "gone", "pdf", "fields", "session"] as const;

/** What was scanned so far, on all phones of a history. No act takes a page away: every one of `saved` has to be somewhere at the end. */
export class Pages {
  private made = 0;
  readonly saved: string[] = [];
  private readonly mark: string;
  constructor(mark = "P") {
    this.mark = mark;
  }
  async save(p: Phone, title: string, in_: FolderRecord): Promise<void> {
    const pages = [1, 2].map(() => `${this.mark}${++this.made}.`);
    await scan(p, title, pages, in_);
    this.saved.push(...pages);
  }
}

export interface User {
  /** Does one thing. Rejects when it can't be done. */
  act(): Promise<void>;
  log: string[];
}

export async function user(p: Phone, roll: Dice, pages: Pages, log: string[] = []): Promise<User> {
  const inbox = await folder(p);
  const folders = [inbox, await folder(p, "finance_receipts"), await ensureChildFolder(p.repo, p.files, inbox, "Flat")];
  const any = <T>(xs: readonly T[]): T => xs[roll(xs.length)]!;
  const act = async (): Promise<void> => {
    const all: ListedDocument[] = await p.rawRepo.listDocuments();
    const d = all.length > 0 ? any(all) : null;
    const other = all.length > 1 ? any(all.filter((x) => x.id !== d!.id)) : null;
    const what = all.length === 0 ? "new" : any(ACTS);
    const title = any(TITLES);
    const to = any(folders);
    log.push(`${what} ${d?.id.slice(-2)} ${other?.id.slice(-2)} ${title} ${to.path}`);
    if (what === "new") return pages.save(p, title, to);
    if (what === "back") {
      const old = await p.rawRepo.listDocuments({ trashed: true });
      return void (old.length > 0 && (await restoreFromTrash(any(old).id, p.deps)));
    }
    if (what === "folder") return void (await renameFolder(p.repo, p.files, folders[2]!.id, any(["Flat", "flat", "Home", "Wohnung"])));
    if (what === "newFolder") {
      folders[2] = await ensureChildFolder(p.repo, p.files, inbox, any(["Flat", "Home"]));
      return;
    }
    if (what === "gone") return deleteFolder(p.repo, p.files, folders[2]!.id, { moveTo: inbox });
    if (!d) return;
    const keys = await keysOf(p, d.id);
    if (what === "rename") return void (await renameDocument(d.id, title, title, p.deps));
    if (what === "move") return void (await moveDocument(d.id, to, p.deps));
    if (what === "trash") return moveToTrash(d.id, p.deps);
    if (what === "turn") return void (await p.docs.rotatePages(d.id, [any(keys)], 90));
    if (what === "order") return void (await p.docs.orderPages(d.id, [...keys].reverse()));
    if (what === "black") return void (await p.docs.setLayers(d.id, any(keys), { layers: [black], assets: {} }));
    if (what === "twice") return void (await p.docs.duplicate(d.id));
    if (what === "pdf") return void (await p.docs.ensurePdf(d.id));
    if (what === "fields") return void (await updateDocumentMeta(d.id, { tags: [title], fields: [{ key: "expiryDate", value: "2098-01-02", confidence: 1 }] }, p.deps));
    if (what === "session") {
      await p.docs.beginEdit(d.id, { reason: "edited" });
      try {
        await p.docs.rotatePages(d.id, [keys[0]!], 180);
        await p.docs.orderPages(d.id, keys);
      } finally {
        await p.docs.endEdit(d.id);
      }
      return;
    }
    if (!other) return;
    if (what === "pages") return void (await p.docs.movePages(d.id, [any(keys)], { docId: other.id, at: 0 }));
    if (what === "copy") return void (await p.docs.copyPages(d.id, [any(keys)], { docId: other.id, at: 9 }));
    if (what === "merge") return void (await p.docs.merge([d.id, other.id], { title, folder: to, keepOriginals: false }));
  };
  return { act, log };
}
