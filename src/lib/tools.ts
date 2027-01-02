/**
 * Every tool of the app, once. "What do you want to do?", "All functions", the camera's sheet, the document
 * menu and tool search all read this list. Ids are the names of the icons in @freedomscan/ui/art.
 */
import { searchFold } from "@freedomscan/core";
import type { CaptureMode, Shortcut, UseProfile } from "@freedomscan/schema";
import type { IconArt } from "@freedomscan/ui/art/native";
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

export interface ToolGroup {
  id: "scan" | "convert" | "read" | "edit" | "write" | "send";
  tools: readonly ToolId[];
}

/** Everything the app can do, by what somebody wants: "All functions", and the camera's sheet. Every tool stands here once. */
export const ALL_TOOLS: readonly ToolGroup[] = [
  { id: "scan", tools: ["scan", "id_card", "receipt", "exam", "book", "handwriting_pad", "whiteboard", "slides", "customs", "student_card", "stamp_camera", "evidence", "count", "qr_scan"] },
  { id: "convert", tools: ["word", "excel", "ppt", "pdf", "pages_to_images", "long_image"] },
  { id: "read", tools: ["text", "translate", "formula", "invoice", "statement", "compare", "tamper"] },
  { id: "edit", tools: ["sign", "watermark", "no_handwriting", "erase", "edit_text", "redact", "fill_form", "title", "pages", "merge", "split", "compress", "encrypt", "collage", "flatten", "retouch", "photo_hd"] },
  { id: "write", tools: ["solve", "grade", "mistakes", "ask", "summary", "proofread", "polish", "coedit", "beautify", "resume"] },
  { id: "send", tools: ["print", "send_pc", "to_album", "backup", "import_images", "import_files", "copies", "id_photo", "wallet", "remind", "qr_make", "greeting", "guide"] },
];

export type AiTab = "general" | "study" | "edit" | "write";
export const AI_TABS: readonly { id: AiTab; tools: readonly ToolId[] }[] = [
  { id: "general", tools: ["ask", "summary", "translate", "tamper"] },
  { id: "study", tools: ["solve", "grade", "mistakes", "formula"] },
  { id: "edit", tools: ["word", "excel", "edit_text", "erase", "no_handwriting"] },
  { id: "write", tools: ["retouch", "proofread", "polish", "coedit", "beautify"] },
];

/** How many things "What do you want to do?" lists by itself. */
export const COMMON = 7;
const USUAL: readonly ToolId[] = ["no_handwriting", "word", "text", "sign", "id_card", "translate", "compress"];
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
 * What "What do you want to do?" lists: the user's choice (saved names may be from another version), or what suits their
 * use, then the usual things. The page that arranges them asks here, too, so that both always show the same.
 */
export function commonTools(profile: Pick<UseProfile, "uses" | "shortcuts">, chosen?: readonly string[] | null): ToolId[] {
  const own = (chosen ?? []).filter(isTool);
  const forUse = profile.uses.length > 0 ? profile.shortcuts.filter((x) => x !== "scan").map(shortcutTool) : [];
  return [...new Set(own.length > 0 ? own : [...forUse, ...USUAL])].slice(0, COMMON);
}

/** What a tool is known by: its name, what it does in plain words, other words for it ("小票", "發不出去"), its id. */
export const toolWords = (id: ToolId, i18n: { t: (key: string) => string; has: (key: string) => boolean }): string[] => [
  i18n.t(`tool2.${id}`),
  i18n.t(`act.${id}`),
  i18n.has(`tool2.${id}.k`) ? i18n.t(`tool2.${id}.k`) : "",
  id.replace(/_/g, " "),
];

/** Where `word` starts in `text`: Chinese anywhere, letters only at the start of a word ("id" is not in "grid"). */
function startOf(text: string, word: string): number {
  const letter = /^[a-z0-9]/.test(word);
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) if (!letter || i === 0 || !/[a-z0-9]/.test(text[i - 1] as string)) return i;
  return -1;
}

/** What people put around the thing they want: "怎么把图片变成 PDF", "how do I make a PDF smaller". */
const AROUND = new RegExp(
  ["怎麼樣?", "怎么样?", "怎樣", "怎样", "如何", "我想要?", "我要", "幫我", "帮我", "請問?", "请问?", "可以", "能不能", "一下子?", "一[點点]", "這個", "这个", "什麼", "什么", "[把將将給给的嗎吗呢啊了]"].join("|"),
  "g",
);
const SMALL = new Set("a an the i to my me of on in it is this that can do does how want need please make get from for with into and".split(" "));

/** A sentence in pieces that can be found one by one: words, and Chinese two characters at a time. */
function piecesOf(query: string): string[] {
  const out: string[] = [];
  for (const run of query.replace(AROUND, " ").match(/[a-z0-9]+|[\u3400-\u9fff]+/g) ?? []) {
    if (/^[a-z0-9]/.test(run)) {
      if (!SMALL.has(run)) out.push(run);
    } else if (run.length === 1) out.push(run);
    else for (let i = 0; i + 2 <= run.length; i++) out.push(run.slice(i, i + 2));
  }
  return [...new Set(out)];
}

/**
 * Tool search. `words` gives what a tool is known by, the most telling first (name, what it does in plain words, extra
 * words, description): tools found by their name come first. 证件 finds 證件. A sentence that no tool has word for word
 * ("去掉手写的字") finds those that have at least half of it.
 */
export function findTools(query: string, words: (id: ToolId) => readonly string[]): ToolId[] {
  const asked = searchFold(query);
  const terms = asked.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const known = TOOL_IDS.filter((id) => id !== "all").map((id) => ({ id, texts: words(id).map(searchFold) }));
  const exact = known.flatMap(({ id, texts }) => {
    // A word counts where it is found first; the tool is as good as its best word.
    const places = terms.map((q) => {
      const n = texts.findIndex((x) => startOf(x, q) >= 0);
      return n < 0 ? -1 : n * 1000 + startOf(texts[n] as string, q);
    });
    return places.includes(-1) ? [] : [{ id, at: Math.min(...places) }];
  });
  if (exact.length > 0) return exact.sort((a, b) => a.at - b.at).map((x) => x.id);
  const pieces = piecesOf(asked);
  if (pieces.length < 2) return pieces[0] && pieces[0] !== asked ? findTools(pieces[0], words) : [];
  return known
    .map(({ id, texts }) => ({ id, share: pieces.filter((q) => texts.some((x) => startOf(x, q) >= 0)).length / pieces.length, at: Math.min(...pieces.map((q) => texts.findIndex((x) => startOf(x, q) >= 0)).filter((n) => n >= 0)) }))
    .filter((x) => x.share >= 0.5)
    .sort((a, b) => b.share - a.share || a.at - b.at)
    .map((x) => x.id);
}
