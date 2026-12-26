/**
 * Reads and writes `.freedomscan/pages/<docId>/` (see `pages.ts` for what lies there). Every file is
 * written completely or not at all (`FileStore.write`), so there is always one complete state.
 */
import type { VersionInfo } from "@freedomscan/schema";
import { shortId } from "../ids.ts";
import { baseName, pagePreviewPath, systemPaths, thumbPath, versionFilePath, type FileStore } from "./files.ts";
import { jpegInfo, uprightSize } from "./jpeg-turn.ts";
import { pagesDir, statePath, versionStatePath, type DocState, type PageOcr, type PageState } from "./pages.ts";
import type { DocumentRecord } from "./types.ts";

/** Versions and undo steps that stay besides the first version. */
export const KEEP_VERSIONS = 20;
export const KEEP_UNDO = 20;

/** Page size assumed until a picture was looked at: A4 at 150 dpi. */
const A4_150 = { width: 1240, height: 1754, dpi: 150 };

/** Older app versions wrote a new state here first; stopped before it had its place, it is the only one. */
const nextStatePath = (docId: string) => `${pagesDir(docId)}/state.new.json`;
const undoPath = (docId: string, rev: number) => `${pagesDir(docId)}/u${rev}.json`;
const historyPath = (docId: string) => `${systemPaths.versions}/${docId}/versions.json`;

export interface Loaded {
  state: DocState;
  /** False: built from what an older app version (or sync) left; nothing is written yet. */
  stored: boolean;
}

/** Every library file a state points to. */
export function filesOf(state: DocState): string[] {
  const out: string[] = [];
  if (state.source) out.push(state.source);
  for (const p of state.pages) {
    out.push(p.image, p.thumb);
    if (p.base) out.push(p.base);
    if (p.photo) out.push(p.photo.file);
    if (p.ocr) out.push(p.ocr);
    if (p.pdfSource) out.push(p.pdfSource);
    out.push(...Object.values(p.assets));
  }
  return out.filter((f) => f !== "");
}

export class PageStore {
  constructor(readonly files: FileStore) {}

  /** A new name in the document's folder; names are never used twice. "f" keeps them apart from v<n>, u<n>. */
  newFile(docId: string, ext: string): string {
    return `${pagesDir(docId)}/f${shortId()}${shortId().slice(0, 4)}.${ext}`;
  }

  /**
   * Null: there is no such file, or it is damaged. When it is there and can't be read right now, this throws: taken
   * for "nothing is stored", the next edit would put a poorer document in its place.
   */
  private async readJson(path: string): Promise<unknown> {
    if (!(await this.files.exists(path))) return null;
    const json = await this.files.readText(path);
    try {
      return JSON.parse(json);
    } catch {
      return null;
    }
  }

  private async readState(path: string): Promise<DocState | null> {
    const s = (await this.readJson(path)) as DocState | null;
    return s?.v === 1 && Array.isArray(s.pages) ? s : null;
  }

  private async newest(docId: string, prefix: "u" | "v"): Promise<DocState | null> {
    for (const n of (await this.numbered(docId, prefix)).reverse()) {
      const s = await this.readState(prefix === "u" ? undoPath(docId, n) : versionStatePath(docId, n));
      if (s) return s;
    }
    return null;
  }

  // Current state ------------------------------------------------------------------------------

  async stored(docId: string): Promise<DocState | null> {
    const s = (await this.readState(statePath(docId))) ?? (await this.readState(nextStatePath(docId)));
    if (s || !(await this.files.exists(statePath(docId)))) return s;
    // It is damaged. The last version is as good, unless something was edited since: then the last undo step is newer.
    const [version, step] = [await this.newest(docId, "v"), await this.newest(docId, "u")];
    return version && step ? (step.rev > version.rev ? step : version) : (version ?? step);
  }

  /** The document's pages: the stored state, or one built from what is there. */
  async load(doc: DocumentRecord): Promise<Loaded> {
    const s = await this.stored(doc.id);
    if (!s) return { state: await this.fromFiles(doc), stored: false };
    // Pages are always written before the index. An index that is ahead means sync replaced the file.
    if (s.version < doc.versionNumber) return { state: this.fromPdf(doc, s.rev + 1), stored: false };
    // Until the first edit the source is the user's own file, which can be moved and renamed.
    if (s.source && !s.source.startsWith(`${systemPaths.dir}/`)) return { state: { ...s, source: pdfPath(doc) }, stored: true };
    return { state: s, stored: true };
  }

  async save(state: DocState, docId: string): Promise<void> {
    await this.files.write(statePath(docId), JSON.stringify(state));
  }

  /** The pages of the document's PDF, none drawn yet. */
  private fromPdf(doc: DocumentRecord, rev: number): DocState {
    const pages = Array.from({ length: Math.max(1, doc.pages) }, (_, i): PageState => ({
      key: `${doc.id}-${doc.versionNumber}-${i + 1}`,
      image: "",
      thumb: "",
      ...paperOf(doc, i),
      photo: null,
      render: null,
      base: null,
      layers: [],
      assets: {},
      ocr: null,
      pdfPage: i,
    }));
    return { v: 1, rev, version: doc.versionNumber, updatedAt: doc.updatedAt, backing: "pdf", pages, source: pdfPath(doc) };
  }

  /**
   * The document's PDF was replaced from outside (sync): from now on its pages are those of the new
   * file. The old pages stay in the history.
   */
  async startOver(doc: DocumentRecord, old: DocState | null): Promise<void> {
    if (old && !(await this.files.exists(versionStatePath(doc.id, old.version)))) await this.seal(old, doc.id);
    for (const rev of await this.numbered(doc.id, "u")) await this.files.remove(undoPath(doc.id, rev));
    await this.save(this.fromPdf(doc, (old?.rev ?? 0) + 1), doc.id);
    await this.files.remove(thumbPath(doc.id));
  }

  /** The new file has the pages these were made for: they stay what they are, and are its version from now on. */
  async goOn(doc: DocumentRecord, old: DocState): Promise<void> {
    if (!(await this.files.exists(versionStatePath(doc.id, old.version)))) await this.seal(old, doc.id);
    const state: DocState = { ...old, rev: old.rev + 1, version: doc.versionNumber, updatedAt: doc.updatedAt };
    await this.save(state, doc.id);
    await this.seal(state, doc.id);
  }

  /**
   * Documents of older app versions (page pictures in `thumbnails/<id>/p<i>.jpg`) and documents that
   * came in through sync (only a PDF). With a PDF the pages stay pages of it: nothing is encoded
   * again and its text layer is kept. `source` is the user's own file until the first edit, which
   * copies it (`own`).
   */
  async fromFiles(doc: DocumentRecord): Promise<DocState> {
    const pdf = pdfPath(doc);
    const hasPdf = await this.files.exists(pdf);
    const pages: PageState[] = [];
    for (let i = 0; i < Math.max(1, doc.pages); i++) {
      const image = pagePreviewPath(doc.id, i + 1);
      const info = doc.meta.pageInfo?.[i];
      const paper = paperOf(doc, i);
      const known = (await this.files.exists(image)) ? await this.sizeOf(image) : null;
      const size = known ? { ...known, dpi: info?.widthPt ? Math.max(30, Math.round(known.width / (info.widthPt / 72))) : 150 } : paper;
      pages.push({
        key: `${doc.id}-${i + 1}`,
        image: known ? image : "",
        thumb: known ? image : "",
        ...size,
        photo: null,
        render: null,
        base: null,
        layers: [],
        assets: {},
        ocr: null,
        ...(hasPdf ? { pdfPage: i } : {}),
      });
    }
    return {
      v: 1,
      rev: 0,
      version: doc.versionNumber,
      updatedAt: doc.updatedAt,
      backing: hasPdf ? "pdf" : "images",
      pages: hasPdf ? pages : pages.filter((p) => p.image !== ""),
      ...(hasPdf ? { source: pdf } : {}),
    };
  }

  /** Upright size of a stored JPEG. */
  async sizeOf(path: string): Promise<{ width: number; height: number } | null> {
    try {
      const i = jpegInfo(await this.files.head(path, 64 * 1024)) ?? jpegInfo(await this.files.read(path));
      return i ? uprightSize(i) : null;
    } catch {
      return null;
    }
  }

  // Undo ---------------------------------------------------------------------------------------

  private async names(docId: string): Promise<string[]> {
    return (await this.files.list(pagesDir(docId)).catch(() => [])).filter((e) => !e.isDirectory).map((e) => e.name);
  }

  private async numbered(docId: string, prefix: "u" | "v"): Promise<number[]> {
    const re = new RegExp(`^${prefix}(\\d+)\\.json$`);
    return (await this.names(docId)).map((n) => Number(re.exec(n)?.[1] ?? -1)).filter((n) => n >= 0).sort((a, b) => a - b);
  }

  async pushUndo(before: DocState, docId: string): Promise<void> {
    await this.files.write(undoPath(docId, before.rev), JSON.stringify(before));
  }

  async canUndo(docId: string): Promise<boolean> {
    return (await this.numbered(docId, "u")).length > 0;
  }

  /** The state before the last edit; `drop` it once it is the current one again. */
  async lastUndo(docId: string): Promise<{ state: DocState; drop(): Promise<void> } | null> {
    for (const rev of (await this.numbered(docId, "u")).reverse()) {
      const state = await this.readState(undoPath(docId, rev));
      const drop = () => this.files.remove(undoPath(docId, rev));
      if (state) return { state, drop };
      await drop();
    }
    return null;
  }

  // Versions -----------------------------------------------------------------------------------

  /** The versions, oldest first. One whose pages are kept but that is not in the list (it was damaged) is added again. */
  async history(docId: string): Promise<VersionInfo[]> {
    const read = await this.readJson(historyPath(docId));
    let list = Array.isArray(read) ? (read as VersionInfo[]) : [];
    for (const n of await this.versionNumbers(docId)) {
      if (list.some((v) => v.number === n)) continue;
      const state = await this.readState(versionStatePath(docId, n));
      if (state) list = [...list, { number: n, author: { kind: "device" }, createdAt: state.updatedAt }];
    }
    return list.sort((a, b) => a.number - b.number);
  }

  async writeHistory(docId: string, list: VersionInfo[]): Promise<void> {
    await this.files.write(historyPath(docId), JSON.stringify(list));
  }

  async versionNumbers(docId: string): Promise<number[]> {
    return this.numbered(docId, "v");
  }

  /** Freeze the pages as version `state.version`. Written again when only texts were added. */
  async seal(state: DocState, docId: string): Promise<void> {
    await this.files.write(versionStatePath(docId, state.version), JSON.stringify(state));
  }

  async version(docId: string, n: number): Promise<DocState | null> {
    return (await this.readState(versionStatePath(docId, n))) ?? (await this.oldVersion(docId, n));
  }

  /** Versions of older app versions: page pictures and a PDF in `versions/<id>/<n>…`. */
  private async oldVersion(docId: string, n: number): Promise<DocState | null> {
    const pages: PageState[] = [];
    const pdf = versionFilePath(docId, n);
    const hasPdf = await this.files.exists(pdf);
    for (let i = 1; ; i++) {
      const image = `${systemPaths.versions}/${docId}/${n}/p${i}.jpg`;
      if (!(await this.files.exists(image))) break;
      const size = (await this.sizeOf(image)) ?? A4_150;
      const dpi = Math.max(30, Math.round(Math.max(size.width, size.height) / 11.69));
      pages.push({ key: `${docId}-v${n}-${i}`, image, thumb: image, width: size.width, height: size.height, dpi, photo: null, render: null, base: null, layers: [], assets: {}, ocr: null, ...(hasPdf ? { pdfPage: i - 1 } : {}) });
    }
    if (pages.length === 0) return null;
    return { v: 1, rev: 0, version: n, updatedAt: "", backing: hasPdf ? "pdf" : "images", pages, ...(hasPdf ? { source: pdf } : {}) };
  }

  // Text ---------------------------------------------------------------------------------------

  async writeOcr(docId: string, ocr: PageOcr): Promise<string> {
    const path = this.newFile(docId, "json");
    await this.files.write(path, JSON.stringify(ocr));
    return path;
  }

  async readOcr(path: string): Promise<PageOcr | null> {
    try {
      return JSON.parse(await this.files.readText(path)) as PageOcr;
    } catch {
      return null;
    }
  }

  // Cleaning up -------------------------------------------------------------------------------

  /**
   * Delete what no kept state uses: files of dropped versions and undo steps. Kept are the current
   * state, the first version, the last `KEEP_VERSIONS` and the last `KEEP_UNDO` undo steps. Runs
   * under the document's lock; `pinned` says which files belong to work that has not written its state
   * yet. It is asked right before a file goes: pages may be on their way into the document meanwhile.
   */
  async collect(docId: string, pinned: (name: string) => boolean = () => false): Promise<number> {
    const current = await this.stored(docId);
    // Without a readable state nothing is certain: keep everything.
    if (!current) return 0;
    const versions = await this.numbered(docId, "v");
    const keepV = new Set([...versions.slice(0, 1), ...versions.slice(-KEEP_VERSIONS)]);
    const undo = await this.numbered(docId, "u");
    const keepU = new Set(undo.slice(-KEEP_UNDO));
    const used = new Set(filesOf(current).map(baseName));
    for (const n of keepV) {
      const s = await this.readState(versionStatePath(docId, n));
      if (!s) return 0;
      for (const f of filesOf(s)) used.add(baseName(f));
    }
    for (const n of keepU) for (const f of filesOf((await this.readState(undoPath(docId, n))) ?? current)) used.add(baseName(f));
    let removed = 0;
    const names = await this.names(docId);
    for (const name of names) {
      const v = /^v(\d+)\.json$/.exec(name);
      const u = /^u(\d+)\.json$/.exec(name);
      // A file that is just being written has ".part" after its name.
      const inUse = used.has(name) || pinned(name.replace(/\.part$/, ""));
      const state = name === "state.json" || (name === "state.new.json" && !names.includes("state.json"));
      const keep = state || (v ? keepV.has(Number(v[1])) : u ? keepU.has(Number(u[1])) : inUse);
      if (keep) continue;
      await this.files.remove(`${pagesDir(docId)}/${name}`);
      removed++;
    }
    return removed;
  }
}

/** Page size from document.json, as pixels at 144 dpi. */
function paperOf(doc: DocumentRecord, i: number): { width: number; height: number; dpi: number } {
  const info = doc.meta.pageInfo?.[i];
  return info?.widthPt && info.heightPt ? { width: Math.max(1, Math.round(info.widthPt * 2)), height: Math.max(1, Math.round(info.heightPt * 2)), dpi: 144 } : A4_150;
}

export const pdfPath = (d: Pick<DocumentRecord, "folderPath" | "fileName">): string => (d.folderPath ? `${d.folderPath}/${d.fileName}` : d.fileName);
