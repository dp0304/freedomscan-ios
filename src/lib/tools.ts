/**
 * Every tool of the app, once. Home, the toolbox, the camera's "all tools" sheet, the document
 * menu and tool search all read this list. Ids are the names of the icons in @freedomscan/ui/art.
 */
import { searchFold } from "@freedomscan/core";
import type { CaptureMode, Shortcut, UseProfile } from "@freedomscan/schema";
import type { IconArt, SceneArt } from "@freedomscan/ui/art/native";
import type { HueName } from "@freedomscan/ui/tokens";

export type ToolId = IconArt;

/** Where the page a tool works on comes from. */
export type SourceKind = "camera" | "photos" | "library" | "files";

export type ToolTarget =
  | { kind: "camera"; mode: CaptureMode; preset?: "slides" | "pad" }
  /** Ask where the page is, make (or pick) a document, then open `docRoute(tool, id)`. */
  | { kind: "source"; from: readonly SourceKind[]; mode?: CaptureMode; many?: boolean; /** Photos stay as they are: no cropping, no cleaning. */ raw?: boolean }
  | { kind: "route"; path: string };

export interface ToolDef {
  id: ToolId;
  hue: HueName;
  open: ToolTarget;
  /** Runs on the phone alone; the others can use the user's own AI account. */
  ai?: boolean;
}

const ANY = ["camera", "photos", "library", "files"] as const;
const SAVED = ["library", "files"] as const;
const cam = (mode: CaptureMode, preset?: "slides" | "pad"): ToolTarget => ({ kind: "camera", mode, ...(preset ? { preset } : {}) });
const src = (from: readonly SourceKind[] = ANY, more: { mode?: CaptureMode; many?: boolean; raw?: boolean } = {}): ToolTarget => ({ kind: "source", from, ...more });
const to = (path: string): ToolTarget => ({ kind: "route", path });

const DEFS: Record<ToolId, Omit<ToolDef, "id">> = {
  // Scan
  scan: { hue: "cobalt", open: cam("document") },
  id_card: { hue: "teal", open: cam("id_card") },
  book: { hue: "amber", open: cam("book") },
  receipt: { hue: "emerald", open: cam("receipt") },
  exam: { hue: "coral", open: cam("exam_paper") },
  whiteboard: { hue: "sky", open: cam("whiteboard") },
  slides: { hue: "coral", open: cam("document", "slides") },
  handwriting_pad: { hue: "violet", open: cam("handwritten_notes", "pad") },
  customs: { hue: "sky", open: cam("customs") },
  student_card: { hue: "cobalt", open: cam("id_card") },
  copies: { hue: "teal", open: to("/tools/id-card") },
  stamp_camera: { hue: "sky", open: to("/tools/stamp-camera") },
  count: { hue: "cobalt", open: to("/tools/count") },
  evidence: { hue: "emerald", open: to("/tools/evidence") },
  greeting: { hue: "coral", open: to("/tools/greeting") },

  // Convert
  word: { hue: "cobalt", open: src() },
  excel: { hue: "emerald", open: src() },
  ppt: { hue: "coral", open: src() },
  pdf: { hue: "coral", open: src(["photos", "files"], { many: true, raw: true }) },
  pages_to_images: { hue: "sky", open: src(SAVED) },
  long_image: { hue: "violet", open: src(["library", "photos", "files"], { many: true, raw: true }) },

  // Bring in
  import_images: { hue: "emerald", open: to("/import?from=photos") },
  import_files: { hue: "amber", open: to("/import?from=files") },
  backup: { hue: "sky", open: to("/me/storage") },

  // Recognise
  text: { hue: "violet", open: src() },
  translate: { hue: "sky", open: src(), ai: true },
  formula: { hue: "violet", open: src() },
  invoice: { hue: "coral", open: src(ANY, { mode: "invoice", many: true }) },
  statement: { hue: "emerald", open: src(ANY, { many: true }) },
  tamper: { hue: "coral", open: src(["photos", "library", "files", "camera"], { raw: true }) },
  compare: { hue: "violet", open: to("/tools/compare") },
  qr_scan: { hue: "cobalt", open: to("/tools/qr") },
  qr_make: { hue: "cobalt", open: to("/tools/qr-make") },

  // Edit and protect
  sign: { hue: "emerald", open: src() },
  watermark: { hue: "sky", open: src() },
  erase: { hue: "pink", open: src() },
  edit_text: { hue: "cobalt", open: src() },
  no_handwriting: { hue: "pink", open: src(ANY, { mode: "exam_paper", many: true }) },
  redact: { hue: "ink", open: src() },
  fill_form: { hue: "teal", open: src() },
  merge: { hue: "violet", open: to("/tools/merge") },
  split: { hue: "amber", open: src(SAVED) },
  compress: { hue: "emerald", open: src(SAVED) },
  encrypt: { hue: "amber", open: src(SAVED) },
  pages: { hue: "cobalt", open: src(SAVED) },
  collage: { hue: "pink", open: src(["library", "photos", "camera", "files"], { many: true, raw: true }) },
  title: { hue: "violet", open: src(SAVED) },
  flatten: { hue: "teal", open: src() },
  retouch: { hue: "violet", open: src() },

  // Pictures
  id_photo: { hue: "sky", open: to("/tools/id-photo") },
  photo_hd: { hue: "amber", open: to("/tools/photo-hd") },

  // Study, work, writing
  solve: { hue: "violet", open: to("/tools/solve"), ai: true },
  grade: { hue: "coral", open: src(ANY, { mode: "exam_paper", many: true }) },
  mistakes: { hue: "amber", open: to("/tools/mistakes") },
  resume: { hue: "cobalt", open: to("/tools/resume") },
  ask: { hue: "violet", open: src(), ai: true },
  summary: { hue: "amber", open: src(), ai: true },
  proofread: { hue: "coral", open: src(), ai: true },
  polish: { hue: "violet", open: src(), ai: true },
  coedit: { hue: "teal", open: src() },
  beautify: { hue: "pink", open: src(), ai: true },

  // Out
  print: { hue: "ink", open: src(["library", "files", "photos", "camera"], { many: true, raw: true }) },
  send_pc: { hue: "sky", open: to("/tools/send") },
  to_album: { hue: "emerald", open: src(SAVED) },
  wallet: { hue: "teal", open: to("/wallet") },
  remind: { hue: "amber", open: to("/reminders") },
  guide: { hue: "cobalt", open: to("/guide") },
  all: { hue: "ink", open: to("/tools") },
};

export const tool = (id: ToolId): ToolDef => ({ id, ...DEFS[id] });
export const TOOL_IDS = Object.keys(DEFS) as ToolId[];

/** Screen that runs a tool on a saved document. Tools not listed don't work on documents. */
const DOC_ROUTES: Partial<Record<ToolId, string>> = {
  word: "convert?to=docx",
  excel: "convert?to=xlsx",
  ppt: "convert?to=pptx",
  pdf: "",
  pages_to_images: "images?as=pages",
  long_image: "images?as=long",
  to_album: "images?as=pages&album=1",
  text: "text",
  translate: "translate",
  formula: "formula",
  invoice: "finance?kind=invoice",
  statement: "finance?kind=statement",
  tamper: "tamper",
  compare: "compare",
  sign: "edit?tool=sign",
  watermark: "edit?tool=watermark",
  erase: "edit?tool=erase",
  edit_text: "edit?tool=lines",
  redact: "edit?tool=redact",
  fill_form: "fill",
  title: "edit?tool=title",
  no_handwriting: "clean",
  flatten: "enhance?preset=flatten",
  retouch: "enhance",
  split: "pages?pick=split",
  pages: "pages",
  collage: "collage",
  compress: "compress",
  encrypt: "encrypt",
  grade: "grade",
  ask: "ask",
  summary: "ask?start=summary",
  proofread: "write?task=proofread",
  polish: "write?task=polish",
  coedit: "coedit",
  beautify: "write?task=beautify",
  print: "print",
  mistakes: "mistakes",
  merge: "merge",
  send_pc: "send",
  copies: "copies",
  wallet: "info?pick=card",
  remind: "info?remind=new",
};

export function docRoute(id: ToolId, docId: string): string | null {
  const r = DOC_ROUTES[id];
  if (r === undefined) return null;
  return r === "" ? `/document/${docId}` : `/doc/${docId}/${r}`;
}

// ---------------------------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------------------------

/** One row of the toolbox: large cards with pictures, or a card of icons. */
export type ToolRow =
  | { row: "tall"; tools: readonly [SceneTool, SceneTool] }
  /** One tall card beside two flat ones. */
  | { row: "tall-left" | "tall-right"; tall: SceneTool; wide: readonly [SceneTool, SceneTool] }
  | { row: "wide"; tools: readonly [SceneTool, SceneTool] }
  | { row: "third"; tools: readonly [SceneTool, SceneTool, SceneTool] }
  | { row: "icons"; tools: readonly ToolId[] };

/** A tool with its picture (usually the one of the same name). */
export interface SceneTool {
  id: ToolId;
  scene: SceneArt;
}
const s = (id: ToolId, scene: SceneArt = id as SceneArt): SceneTool => ({ id, scene });

export interface ToolSection {
  id: "scan" | "convert" | "edit" | "read" | "learn" | "import" | "handy" | "more";
  rows: readonly ToolRow[];
}

export const TOOLBOX: readonly ToolSection[] = [
  {
    id: "scan",
    rows: [
      { row: "tall-left", tall: s("id_card"), wide: [s("id_photo"), s("book")] },
      { row: "icons", tools: ["scan", "exam", "receipt", "customs", "whiteboard", "slides", "handwriting_pad", "copies"] },
    ],
  },
  {
    id: "convert",
    rows: [
      { row: "third", tools: [s("word"), s("excel"), s("ppt")] },
      { row: "wide", tools: [s("pages_to_images", "images"), s("long_image")] },
    ],
  },
  {
    id: "read",
    rows: [
      { row: "tall", tools: [s("text"), s("translate")] },
      { row: "wide", tools: [s("invoice"), s("statement")] },
      { row: "third", tools: [s("formula"), s("compare"), s("tamper")] },
    ],
  },
  {
    id: "edit",
    rows: [
      { row: "tall-right", tall: s("sign"), wide: [s("erase"), s("edit_text")] },
      { row: "tall-left", tall: s("watermark"), wide: [s("no_handwriting"), s("collage")] },
      { row: "icons", tools: ["merge", "split", "compress", "encrypt", "pages", "fill_form", "redact", "title"] },
    ],
  },
  {
    id: "learn",
    rows: [
      { row: "tall-left", tall: s("solve"), wide: [s("grade"), s("mistakes")] },
      { row: "wide", tools: [s("resume"), s("photo_hd")] },
    ],
  },
  {
    id: "handy",
    rows: [
      { row: "wide", tools: [s("count"), s("qr_scan", "qr")] },
      { row: "wide", tools: [s("stamp_camera"), s("evidence")] },
      { row: "wide", tools: [s("import_images"), s("import_files")] },
    ],
  },
  {
    id: "more",
    rows: [
      { row: "third", tools: [s("print"), s("send_pc"), s("backup")] },
      { row: "icons", tools: ["wallet", "remind", "to_album", "qr_make", "greeting", "pdf", "flatten", "retouch"] },
    ],
  },
];

export interface ToolGroup {
  id: "scan" | "convert" | "edit" | "read" | "learn" | "photo" | "special" | "output";
  tools: readonly ToolId[];
}

/** The "all tools" sheet: every tool as an icon, by what it is for. */
export const ALL_TOOLS: readonly ToolGroup[] = [
  { id: "scan", tools: ["scan", "id_card", "book", "exam", "receipt", "customs", "whiteboard", "slides", "handwriting_pad"] },
  { id: "convert", tools: ["word", "excel", "ppt", "pdf", "pages_to_images", "long_image"] },
  { id: "read", tools: ["text", "translate", "formula", "invoice", "statement", "compare", "qr_scan", "tamper"] },
  { id: "edit", tools: ["sign", "watermark", "erase", "edit_text", "no_handwriting", "redact", "fill_form", "title", "pages", "merge", "split", "compress", "encrypt", "collage", "flatten"] },
  { id: "learn", tools: ["solve", "grade", "mistakes", "ask", "summary", "proofread", "polish", "coedit", "beautify", "resume"] },
  { id: "photo", tools: ["id_photo", "photo_hd", "retouch"] },
  { id: "special", tools: ["stamp_camera", "count", "evidence", "greeting", "qr_make"] },
  { id: "output", tools: ["print", "send_pc", "to_album", "wallet", "remind", "backup", "import_images", "import_files"] },
];

export type AiTab = "general" | "study" | "edit" | "write";
export const AI_TABS: readonly { id: AiTab; tools: readonly ToolId[] }[] = [
  { id: "general", tools: ["ask", "summary", "translate", "tamper"] },
  { id: "study", tools: ["solve", "grade", "mistakes", "formula"] },
  { id: "edit", tools: ["word", "excel", "edit_text", "erase", "no_handwriting"] },
  { id: "write", tools: ["retouch", "proofread", "polish", "coedit", "beautify"] },
];

/** Home: seven tools, then "all tools". The user's purposes come first. */
const HOME_DEFAULT: readonly ToolId[] = ["id_card", "text", "word", "excel", "id_photo", "no_handwriting", "translate"];
const SHORTCUT_TOOL: Record<Shortcut, ToolId> = {
  exam_clean: "no_handwriting",
  book_scan: "book",
  extract_text: "text",
  mistake_book: "mistakes",
  scan: "scan",
  pdf_to_word: "word",
  table_to_excel: "excel",
  sign: "sign",
  scan_receipt: "receipt",
  scan_bill: "invoice",
  scan_id: "id_card",
  expiring: "wallet",
  id_front_back: "copies",
  id_photo: "id_photo",
  packet: "merge",
  compress_to_size: "compress",
};
export const shortcutTool = (x: Shortcut): ToolId => SHORTCUT_TOOL[x];

const isTool = (id: string): id is ToolId => id !== "all" && id in DEFS;

/**
 * The tools on the home screen: the user's choice (saved names may be from another version), or what suits their use.
 * Who skipped the question about it gets the ordinary ones. Home and the page that arranges them both ask here: when
 * each had its own idea of "skipped", the page listed tools that were not on home.
 */
export function homeTools(profile: Pick<UseProfile, "uses" | "shortcuts">, chosen?: readonly string[] | null): ToolId[] {
  const own = (chosen ?? []).filter(isTool);
  const forUse = profile.uses.length > 0 ? profile.shortcuts.filter((x) => x !== "scan").map(shortcutTool) : [];
  return [...new Set(own.length > 0 ? own : [...forUse, ...HOME_DEFAULT])].slice(0, 7);
}

/** Where `word` starts in `text`: Chinese anywhere, letters only at the start of a word ("id" is not in "grid"). */
function startOf(text: string, word: string): number {
  const letter = /^[a-z0-9]/.test(word);
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) if (!letter || i === 0 || !/[a-z0-9]/.test(text[i - 1] as string)) return i;
  return -1;
}

/**
 * Tool search. `words` gives what a tool is known by, the most telling first (name, extra words, description):
 * tools found by their name come first. 证件 finds 證件.
 */
export function findTools(query: string, words: (id: ToolId) => readonly string[]): ToolId[] {
  const terms = searchFold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const scored = TOOL_IDS.filter((id) => id !== "all").flatMap((id) => {
    const texts = words(id).map(searchFold);
    // A word counts where it is found first; the tool is as good as its best word.
    const places = terms.map((q) => {
      const n = texts.findIndex((x) => startOf(x, q) >= 0);
      return n < 0 ? -1 : n * 1000 + startOf(texts[n] as string, q);
    });
    return places.includes(-1) ? [] : [{ id, at: Math.min(...places) }];
  });
  return scored.sort((a, b) => a.at - b.at).map((x) => x.id);
}
