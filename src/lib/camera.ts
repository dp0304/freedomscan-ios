/**
 * Camera modes (§8.2.1, §8.2.2, §12.6, §13.4). Pure data + helpers; the screen lives in app/camera.tsx.
 */
import { MODES_SAVE_TO_PHOTOS_BY_DEFAULT, type CaptureMode } from "@freedomscan/schema";
import type { FilterMode, QualityReport } from "@freedomscan/imaging";
import type { ToolId } from "./tools.ts";

/** A stop of the camera's dial: what is photographed, and what happens with it. */
export type DialId = "word" | "text" | "sign" | "document" | "card" | "exam" | "book" | "bill" | "solve" | "translate" | "board" | "customs" | "photo";

export interface DialStop {
  id: DialId;
  mode: CaptureMode;
  /** Kinds of the same thing, chosen above the dial. The first is `mode`. */
  kinds?: readonly CaptureMode[];
  /** Opens with the finished document. */
  then?: ToolId;
  /** The picture goes to this screen as it is (`photo` parameter): no page is looked for. */
  screen?: string;
}

/** The plain scan stands in the middle, what is used most right beside it. */
export const DIAL: readonly DialStop[] = [
  { id: "translate", mode: "document", then: "translate" },
  { id: "text", mode: "document", then: "text" },
  { id: "word", mode: "document", then: "word" },
  { id: "sign", mode: "contract", then: "sign" },
  { id: "document", mode: "document" },
  { id: "card", mode: "id_card", kinds: ["id_card", "passport", "business_card", "insurance_card"] },
  { id: "exam", mode: "exam_paper" },
  { id: "bill", mode: "receipt", kinds: ["receipt", "invoice", "bill"] },
  { id: "book", mode: "book" },
  { id: "solve", mode: "mistake", screen: "/tools/solve" },
  { id: "customs", mode: "customs" },
  { id: "board", mode: "whiteboard" },
  { id: "photo", mode: "old_photo", screen: "/tools/photo-hd" },
];

export const dialStop = (id: DialId): DialStop => DIAL.find((d) => d.id === id)!;

/** Where the dial stands for a mode and the tool that follows; unknown pairs are plain documents. */
export function dialFor(mode: CaptureMode, then: string | null = null): DialStop {
  const fits = (d: DialStop) => d.mode === mode || d.kinds?.includes(mode) === true;
  return DIAL.find((d) => fits(d) && d.then !== undefined && d.then === then) ?? DIAL.find((d) => fits(d) && !d.then && !d.screen) ?? dialStop("document");
}

/** Things photographed as documents that need another look than paper. */
export const PRESETS: Record<"slides" | "pad", { mode: CaptureMode; look: FilterMode }> = {
  // Slides have dark and coloured grounds: whitening them would wash them out.
  slides: { mode: "document", look: "color" },
  // Light strokes on a dark tablet: turned into ink on paper.
  pad: { mode: "handwritten_notes", look: "invert" },
};

/** What the live finder looks for. `auto`: the picture may be taken by itself. */
export function liveSetup(mode: CaptureMode): { detect: "page" | "card" | "none"; guide: number | null; auto: boolean } {
  const { guide } = modeSpec(mode);
  switch (guide) {
    case "portrait":
    case "region":
      return { detect: "none", guide: null, auto: false };
    case "card":
      return { detect: "card", guide: guideAspect("card"), auto: true };
    case "passport":
      return { detect: "page", guide: guideAspect("passport"), auto: true };
    case "receipt":
    case "book":
      return { detect: "page", guide: null, auto: true };
    case "document":
      // Boards hang on walls with frames, doors and windows around them.
      return mode === "whiteboard" ? { detect: "page", guide: null, auto: false } : { detect: "page", guide: guideAspect("document"), auto: true };
  }
}

/** Every mode, the most used first (long press on the scan button). */
export const MODE_DIAL_ORDER: CaptureMode[] = [
  "document",
  "id_card",
  "id_photo",
  "exam_paper",
  "receipt",
  "book",
  "customs",
  "passport",
  "invoice",
  "bill",
  "business_card",
  "mistake",
  "whiteboard",
  "handwritten_notes",
  "form",
  "contract",
  "warranty",
  "insurance_card",
  "tax_form",
  "certificate",
  "medical_record",
  "old_photo",
  "kids_art",
];

export type FrameGuide = "document" | "card" | "passport" | "portrait" | "receipt" | "book" | "region";

export interface ModeSpec {
  mode: CaptureMode;
  /** Multi-page capture with a thumbnail strip (§8.2.1). */
  multiPage: boolean;
  /** Two-sided items: prompt "turn it over" after the first side (§8.2.2 ID / business / insurance card). */
  sides: readonly ("front" | "back")[] | null;
  defaultFilter: FilterMode;
  facing: "back" | "front";
  guide: FrameGuide;
  /** §8.9.6: old photos, kids' art and ID photos save a copy to Photos by default. */
  saveToPhotosByDefault: boolean;
  /** Extra step after warping (§8.2.2 "processing" column). */
  cleanup: "none" | "ruled_lines";
  /** Business cards don't go into the library (they become contacts, §8.2.2) — TODO native contacts. */
  entersLibrary: boolean;
}

/** The look a page starts with. All other modes leave it to the page ("auto"): cards, passports and certificates come out best that way, too. */
const START_LOOK: Partial<Record<CaptureMode, FilterMode>> = {
  whiteboard: "whiteboard",
  kids_art: "color",
  old_photo: "enhance",
  id_photo: "original",
};

const SINGLE_PAGE: ReadonlySet<CaptureMode> = new Set<CaptureMode>([
  "id_photo",
  "receipt",
  "mistake",
  "whiteboard",
  "certificate",
  "kids_art",
]);

function guideFor(mode: CaptureMode, twoSided: boolean): FrameGuide {
  if (mode === "id_photo") return "portrait";
  if (twoSided) return "card";
  switch (mode) {
    case "passport":
      return "passport";
    case "receipt":
      return "receipt";
    case "book":
      return "book";
    case "mistake":
      return "region";
    default:
      return "document";
  }
}

export function modeSpec(mode: CaptureMode): ModeSpec {
  const twoSided = mode === "id_card" || mode === "business_card" || mode === "insurance_card";
  const guide = guideFor(mode, twoSided);
  return {
    mode,
    multiPage: !SINGLE_PAGE.has(mode) && !twoSided,
    sides: twoSided ? (["front", "back"] as const) : null,
    defaultFilter: START_LOOK[mode] ?? "auto",
    facing: "back",
    guide,
    saveToPhotosByDefault: MODES_SAVE_TO_PHOTOS_BY_DEFAULT.has(mode),
    cleanup: mode === "handwritten_notes" ? "ruled_lines" : "none",
    entersLibrary: mode !== "business_card",
  };
}

/** Target page aspect (width / height) used when no corners are detected, by frame guide. */
export function guideAspect(guide: FrameGuide): number {
  switch (guide) {
    case "card":
      return 85.6 / 53.98;
    case "passport":
      // ID-3 (TD3) passport data page, ISO/IEC 7810: 125 × 88 mm.
      return 125 / 88;
    case "portrait":
      return 35 / 45;
    case "receipt":
      return 1 / 2.6;
    case "book":
      return 4 / 3;
    case "region":
      return 4 / 3;
    case "document":
      return 210 / 297;
  }
}

/**
 * Whether the finder may count down to a shot. It gives the word once and then waits for another page: nobody may miss it, not
 * before the camera is `ready` either, when it is opened over a page that lies there already.
 */
export const mayFire = (s: { auto: boolean; ready: boolean; focused: boolean; /** A picture is being taken, or the scan is over. */ busy: boolean; /** Something is open above the picture. */ covered: boolean }): boolean => s.auto && s.ready && s.focused && !s.busy && !s.covered;

/**
 * What is said while the page lies still. `taken`: it is in the scan already and the finder waits for
 * another one. `missed`: the shot failed, and the finder will not try this page again. The other side of
 * a card is no "next page": there it says to turn it over.
 */
export function stillTip({ auto, taken, missed = false, sides, done }: { auto: boolean; taken: boolean; missed?: boolean; /** Pictures one thing takes, null: as many as there are pages. */ sides: number | null; done: number }): "ca.h.tap" | "ca.h.ready" | "ca.h.turn" | "ca.h.next" {
  if (taken && sides !== null && done > 0 && done < sides) return "ca.h.turn";
  if (!auto || (missed && !taken)) return "ca.h.tap";
  return taken ? "ca.h.next" : "ca.h.ready";
}

/** Where the phone has to go. */
export type Way = "go_left" | "go_right" | "go_up" | "go_down";

/** So near the edge of the picture a side counts as cut off: the finder ends a page that goes on outside right there. */
const EDGE = 0.012;
/** Less room than this on the other side is not worth a move. */
const ROOM = 0.05;

/**
 * For a page that does not fit (corners as fractions of the camera picture): it sticks out on one side and
 * has room on the other, which way to go. Null: only further away helps.
 */
export function wayTo(page: readonly { x: number; y: number }[] | null): Way | null {
  if (!page || page.length === 0) return null;
  const xs = page.map((p) => p.x);
  const ys = page.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const sides: { way: Way; over: number; room: number }[] = [
    { way: "go_left", over: -x0, room: 1 - x1 },
    { way: "go_right", over: x1 - 1, room: x0 },
    { way: "go_up", over: -y0, room: 1 - y1 },
    { way: "go_down", over: y1 - 1, room: y0 },
  ];
  const cut = sides.filter((s) => s.over > -EDGE);
  // Without room there, moving would only cut off the other side.
  if (cut.length === 0 || cut.some((s) => s.room < Math.max(0, s.over) + ROOM)) return null;
  return cut.reduce((a, b) => (b.over > a.over + EDGE || (b.over > a.over - EDGE && b.room > a.room) ? b : a)).way;
}

/** What makes a photo worth taking again. */
export type Flaw = "blurry" | "glare" | "both";

/** Lamps shine in whiteboards and glossy pictures: their looks deal with it. Portraits have shiny foreheads. */
const SHINES: ReadonlySet<CaptureMode> = new Set(["whiteboard", "old_photo", "kids_art", "id_photo"]);
/** Share of the page under a lamp's reflection from which something is likely to be washed out. */
const GLARE = 0.008;

/** Pictures have soft parts of their own. */
const SOFT: ReadonlySet<CaptureMode> = new Set(["old_photo", "kids_art"]);
/** On these it is the small print that counts, whatever else there is on them. */
const SMALL_PRINT: ReadonlySet<CaptureMode> = new Set(["id_card", "passport", "customs"]);

/**
 * Told in review: a blurred page, or one with a lamp's reflection on it. Fingers and dim light are repaired.
 * `picture`: it is a photograph, or something painted; then only its edges can tell that the shot was shaken.
 */
export function flawOf(report: Pick<QualityReport, "hints" | "glareRatio" | "outlineSigma"> | null | undefined, mode: CaptureMode, picture = SOFT.has(mode)): Flaw | null {
  if (!report) return null;
  const blurry = report.hints.includes("blurry") && !(picture && !SMALL_PRINT.has(mode) && report.outlineSigma === undefined);
  const glare = report.glareRatio >= GLARE && !SHINES.has(mode);
  return blurry ? (glare ? "both" : "blurry") : glare ? "glare" : null;
}

export type FlashSetting = "off" | "auto" | "on" | "torch";
export const FLASH_SETTINGS: readonly FlashSetting[] = ["off", "auto", "on", "torch"];
