/**
 * The capture session: pages taken in the camera until they are saved (or discarded) in review.
 * A tiny observable store (useSyncExternalStore-friendly), no React dependency.
 *
 * A capture is one photo. Most captures give one page; a book spread split in two gives two pages
 * that share `captureId` (`part` left / right). Pages are edited on a fast preview; the
 * full-resolution page is rendered when the document is saved (`full`).
 */
import type { CaptureMode, PaperSize } from "@freedomscan/schema";
import type { AutoFixId, FilterMode, Quad } from "@freedomscan/imaging";
import type { Flaw } from "./camera.ts";
import type { AdjustValues } from "./pipeline/page-edits.ts";
import type { CustomsKind, FlattenWish, HandwritingChoice, ModeFindings, NormStroke, Rotation } from "./pipeline/plan.ts";

export type PageStatus = "processing" | "ready" | "error";

/** A rendered image file. */
export interface Rendered {
  uri: string;
  width: number;
  height: number;
}

/** The full-resolution page (and the exam's blank version), with its physical resolution. */
export interface FullRender extends Rendered {
  blank: Rendered | null;
  dpi: number;
  /** Rendering inputs it was made from; a different key means it is stale. */
  key: string;
}

export interface SessionPage {
  id: string;
  /** The photo this page comes from (shared by both halves of a split book spread). */
  captureId: string;
  part: "left" | "right" | null;
  /** Downscaled upright source JPEG (≤ 1600 px, cache dir): detection, corners, previews. */
  sourceUri: string;
  sourceWidth: number;
  sourceHeight: number;
  /** Upright full-resolution source (≤ 4096 px) for the stored page. */
  fullUri: string | null;
  fullWidth: number;
  fullHeight: number;
  /** Corners in `sourceUri` pixels. */
  quad: Quad;
  /** Width / height of the flat page (estimated once from the quad). */
  aspect: number;
  detected: boolean;
  /** Corners need the user's eye (nothing found or an unreliable outline): the corner editor opens for it. */
  cornersUncertain?: boolean;
  filter: FilterMode;
  rotation: Rotation;
  /** Who decided on `rotation`: turned by its text, found to be fine, or turned by the user. Absent: nobody looked yet. */
  upright?: "auto" | "ok" | "user";
  /** One-tap fix on, and what it applied (on the preview). */
  autoFix: boolean;
  fixes: AutoFixId[] | null;
  /** A copy for the reader, not for the eye: the photo's own colours, but repaired by `fixes`. */
  forReading?: boolean;
  /** Bent paper; absent: as the automatic fix finds it. */
  flatten?: FlattenWish;
  adjust: AdjustValues;
  /** Exam: brush touch-ups of the blank page. */
  strokes: NormStroke[];
  /** Customs: what this page is (auto = by MRZ / paper colour). */
  customsKind: CustomsKind;
  /** What the mode step found (MRZ, carbon paper, gutter…). */
  found: ModeFindings | null;
  /** Rendered preview (≤ 1200 px) of the page as edited. */
  outputUri: string | null;
  outputWidth: number;
  outputHeight: number;
  thumbUri: string | null;
  /** Exam: preview of the blank page. */
  blankUri: string | null;
  blankThumbUri: string | null;
  full: FullRender | null;
  /** Why the photo should be taken again. */
  flaw?: Flaw | null;
  status: PageStatus;
  error?: string;
}

export type SessionPurpose = "library" | "id_card_tool" | "id_photo_tool";

/** True-size copies page (ID cards, passport / MRZ pages). */
export interface CopyOptions {
  enabled: boolean;
  paper: PaperSize;
  watermark: string;
}

export interface SessionOptions {
  /** Book: split each spread into two pages. */
  bookSplit: boolean;
  /** Exam: what to take off, and which version the preview shows. */
  handwriting: HandwritingChoice;
  /** Exam without the network: take off black pen too, at a risk for the print (off by default). */
  examMore: boolean;
  examView: "original" | "blank";
  copies: CopyOptions;
  /** Several photos: one document per photo instead of one multi-page document (default off). */
  separate: boolean;
}

export const DEFAULT_SESSION_OPTIONS: SessionOptions = {
  bookSplit: true,
  handwriting: "all",
  examMore: false,
  examView: "blank",
  copies: { enabled: true, paper: "A4", watermark: "" },
  separate: false,
};

export interface CopySheet {
  /** A4 / Letter pages with the copies at 1:1 (usually one). */
  pages: (Rendered & { thumbUri: string | null })[];
  dpi: number;
  /** Inputs it was made from. */
  key: string;
  /** Layout warnings (CopyWarningCode) per item. */
  warnings: { item: number; code: string }[];
  /** Made from the full-resolution pages (at save). */
  final: boolean;
}

export interface CaptureSession {
  id: string;
  mode: CaptureMode;
  purpose: SessionPurpose;
  source: "camera" | "photos";
  startedAt: string;
  pages: SessionPage[];
  options: SessionOptions;
  /** ID card / customs: the 1:1 copies page (computed from the pages). */
  copySheet: CopySheet | null;
  /** Name the user typed; null while the app names the document itself. */
  title: string | null;
  /** Tool that opens with the finished document (its id in `lib/tools.ts`). */
  then: string | null;
  /** Library path of the folder it goes to; null: by document type. */
  folder: string | null;
  /** The pages go into this document instead of a new one. */
  addTo: AddTo | null;
}

export interface AddTo {
  docId: string;
  /** 0 = before the first page. */
  at: number;
}

/** What starting a session needs; the rest has defaults. */
export type SessionInit = Omit<CaptureSession, "pages" | "options" | "copySheet" | "title" | "then" | "folder" | "addTo"> &
  Partial<Pick<CaptureSession, "title" | "then" | "folder" | "addTo">> & { options?: Partial<SessionOptions> };

type Listener = () => void;

export class SessionStore {
  private session: CaptureSession | null = null;
  private listeners = new Set<Listener>();

  get = (): CaptureSession | null => this.session;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(next: CaptureSession | null): void {
    this.session = next;
    for (const l of this.listeners) l();
  }

  start(init: SessionInit): CaptureSession {
    const s: CaptureSession = { title: null, then: null, folder: null, addTo: null, ...init, pages: [], options: { ...DEFAULT_SESSION_OPTIONS, ...init.options }, copySheet: null };
    this.set(s);
    return s;
  }

  setMode(mode: CaptureMode): void {
    if (this.session) this.set({ ...this.session, mode });
  }

  setOptions(patch: Partial<SessionOptions>): void {
    if (this.session) this.set({ ...this.session, options: { ...this.session.options, ...patch } });
  }

  setTitle(title: string | null): void {
    if (this.session) this.set({ ...this.session, title });
  }

  setCopySheet(sheet: CopySheet | null): void {
    if (this.session) this.set({ ...this.session, copySheet: sheet });
  }

  addPage(page: SessionPage): void {
    if (!this.session) return;
    this.set({ ...this.session, pages: [...this.session.pages, page] });
  }

  replacePage(id: string, page: SessionPage): void {
    if (!this.session) return;
    this.set({ ...this.session, pages: this.session.pages.map((p) => (p.id === id ? page : p)) });
  }

  updatePage(id: string, patch: Partial<SessionPage>): void {
    if (!this.session) return;
    this.set({ ...this.session, pages: this.session.pages.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  }

  /** Replace all pages of a capture (split / unsplit / retake), keeping their place. */
  replaceCapture(captureId: string, pages: SessionPage[]): void {
    if (!this.session) return;
    const cur = this.session.pages;
    const at = cur.findIndex((p) => p.captureId === captureId);
    const rest = cur.filter((p) => p.captureId !== captureId);
    const index = at < 0 ? rest.length : Math.min(at, rest.length);
    this.set({ ...this.session, pages: [...rest.slice(0, index), ...pages, ...rest.slice(index)] });
  }

  /** Puts a page back where it was (undo of a deletion). */
  insertPage(page: SessionPage, at: number): void {
    if (!this.session || this.session.pages.some((p) => p.id === page.id)) return;
    const pages = [...this.session.pages];
    pages.splice(Math.max(0, Math.min(at, pages.length)), 0, page);
    this.set({ ...this.session, pages });
  }

  setThen(then: string | null): void {
    if (this.session) this.set({ ...this.session, then });
  }

  setFolder(folder: string | null): void {
    if (this.session) this.set({ ...this.session, folder });
  }

  removePage(id: string): void {
    if (!this.session) return;
    this.set({ ...this.session, pages: this.session.pages.filter((p) => p.id !== id) });
  }

  /** Move a page by `delta` positions (clamped). */
  movePage(id: string, delta: number): void {
    if (!this.session) return;
    const pages = [...this.session.pages];
    const from = pages.findIndex((p) => p.id === id);
    if (from < 0) return;
    const to = Math.max(0, Math.min(pages.length - 1, from + delta));
    if (to === from) return;
    const [page] = pages.splice(from, 1);
    pages.splice(to, 0, page as SessionPage);
    this.set({ ...this.session, pages });
  }

  /** Pages in a new order; ids left out keep their order and go to the end. */
  orderPages(ids: readonly string[]): void {
    if (!this.session) return;
    const rank = new Map(ids.map((id, i) => [id, i]));
    const pages = this.session.pages.map((p, i) => ({ p, k: rank.get(p.id) ?? ids.length + i }));
    pages.sort((a, b) => a.k - b.k);
    this.set({ ...this.session, pages: pages.map((x) => x.p) });
  }

  /** Takes up a session that was put aside, as it was. */
  restore(session: CaptureSession): void {
    this.set(session);
  }

  /** The scan is over: saved or thrown away. (One that is only put aside goes through `unfinished.ts`.) */
  clear(): void {
    this.set(null);
  }
}

export const sessionStore = new SessionStore();

/** A page of a scan that can't be made in full size, and which one it is (the first is 1). */
export class UndrawnPage extends Error {
  readonly page: number;
  constructor(page: number, cause: unknown) {
    super(`page ${page}: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "UndrawnPage";
    this.page = page;
  }
}

/** Pages of a capture, in session order. */
export function captureParts(session: CaptureSession, captureId: string): SessionPage[] {
  return session.pages.filter((p) => p.captureId === captureId);
}

/** Split / unsplit the pages of a book capture: page ids, parts and the edits they inherit. */
export function partsFor(template: SessionPage, split: boolean): SessionPage[] {
  const base: SessionPage = {
    ...template,
    outputUri: null,
    outputWidth: 0,
    outputHeight: 0,
    thumbUri: null,
    blankUri: null,
    blankThumbUri: null,
    full: null,
    status: "processing",
  };
  if (!split) return [{ ...base, id: template.captureId, part: null }];
  return [
    { ...base, id: `${template.captureId}-l`, part: "left" },
    { ...base, id: `${template.captureId}-r`, part: "right" },
  ];
}
