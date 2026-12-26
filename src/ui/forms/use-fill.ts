/**
 * A form while it is filled in: the blanks of all its pages, what stands in them, the one that is open and
 * what deserves another look. The values are layers of the page editor, so undo, saving and moving are its.
 */
import { cardChoices, dateFor, readForm, type CardChoice, type CardKey, type CardOffer, type Doubt, type FormOptions } from "@freedomscan/core";
import { changedFields, choiceValue, countBlanks, dayBlanks, type FieldValues, type FormCount, heldBy, isFilled, isStarted, neighbour, newsFor, planCard, shownText, twinsOf } from "@freedomscan/core/sheet";
import type { FoundBlank as Blank } from "@freedomscan/ocr/blanks";
import type { ProfileCard } from "@freedomscan/schema";
import { blankAt, blankOfLayer, type BlankValue, formPage, type FormPage, freeBlank, holds, isAnswer, isFormLayer, layersFor, signatureFor, valueOf, withValue } from "@freedomscan/studio/forms";
import type { Hotspot, Layer, PageArea } from "@freedomscan/studio/types";
import { useEffect, useMemo, useRef, useState } from "react";
import { putLayer, type PageDraft } from "../../lib/editor.ts";
import { fieldsOn, printOnly } from "../../lib/forms/fields.ts";
import { withLayout } from "../../lib/words/layout.ts";
import { docs } from "../../native/docs.ts";
import { isCancelled } from "../../native/engine/index.ts";
import { findOnPage } from "../../native/find-blanks.ts";
import { type InkItem, inkUri } from "../../native/ink-store.ts";
import { type PdfForm, pdfFormOf } from "../../native/pdf-form.ts";
import type { Editor } from "../editor/use-editor.ts";

/** A form of more pages is a booklet: the others are looked at when they are opened. */
const AHEAD = 12;
/** Print of a page on which nothing was read. */
const USUAL_TEXT = 0.0125;
/** What stands in the fields of a PDF gets its look from the file, mostly this one. */
const FIELD_INK = "#16181D";

interface Found {
  /** The picture it was found on: another one is another page. */
  mark: string;
  status: "ready" | "sideways" | "failed";
  blanks: Blank[];
  textSize: number;
}

export interface Choice {
  value: BlankValue;
  text: string;
  key: CardChoice["key"];
  who?: ProfileCard;
}

export interface Fill {
  /** Of the page on the screen. */
  status: "reading" | "ready" | "none" | "sideways";
  /** Other pages are still being looked at. */
  more: boolean;
  /** What stands on the pages changes only by hand from now on: a form on paper, or a file whose answers were all taken off the pages. */
  settled: boolean;
  /** Of all pages, in order. */
  blanks: readonly Blank[];
  count: FormCount;
  spots: Hotspot[];
  valueOf(b: Blank): BlankValue;
  open: Blank | null;
  /** Where it is, with enough around it to see what it is about. */
  area: PageArea | null;
  show(b: Blank | null): void;
  step(by: 1 | -1): void;
  canStep(by: 1 | -1): boolean;
  /** A finger on the page. */
  tap(x: number, y: number): void;
  pick(layerId: string): void;
  write(b: Blank, value: BlankValue): void;
  /** Ends a run of typing: what comes next is an undo step of its own. */
  settle(): void;
  sign(b: Blank, i: InkItem, tint: string): void;
  /** Puts what the card has into every blank that is still empty. How many it were. */
  apply(card: ProfileCard): number;
  /** What the cards have for a blank, the best first. `who`: from the card of somebody else, as for an emergency contact. */
  choices(b: Blank, cards: readonly ProfileCard[], mine: ProfileCard | null): Choice[];
  /** A day for a blank that takes one. */
  isDay(b: Blank): boolean;
  day(b: Blank, iso: string): BlankValue | null;
  /** The keys that suit what the blank asks for. */
  keys(b: Blank): "default" | "phone-pad" | "email-address";
  doubts: readonly { blank: Blank; doubt: Doubt }[];
  /** The same by the names of the blanks, to be written down and found again. */
  doubtful: (readonly [string, Doubt])[];
  take(doubtful: readonly (readonly [string, Doubt])[]): void;
  /** What the form asks for and the last card used didn't have. */
  missing: readonly CardKey[];
  /** What was typed here and this card (null: no card at all) doesn't know yet. */
  news(card: ProfileCard | null): readonly CardOffer[];
  recolor(color: string): void;
  /** Something was filled in since the form was opened. */
  begun: boolean;
  /** The document came as a fillable PDF: which of its fields have another answer now, and the pages of the file that show one. Null: a form on paper. */
  answers: (() => { values: FieldValues; pages: number[] }) | null;
}

export function useFill(ed: Editor | null | undefined, opts: FormOptions, color: string, onError: (e: unknown) => void): Fill | null {
  const [found, setFound] = useState<Readonly<Record<string, Found>>>({});
  const [openName, setOpen] = useState<string | null>(null);
  /** Blanks that are not on the form: put there by a finger. */
  const [free, setFree] = useState<Blank | null>(null);
  const [doubts, setDoubts] = useState<ReadonlyMap<string, Doubt>>(new Map());
  const [missing, setMissing] = useState<readonly CardKey[]>([]);
  /** Undefined: not looked into the file yet. */
  const [form, setForm] = useState<PdfForm | null | undefined>(undefined);
  const latest = useRef(ed);
  latest.current = ed;
  const known = useRef(found);
  known.current = found;

  /** Pages that are looked at before they are opened: the first ones, and those with answers from the last time. */
  const isAhead = (i: number): boolean => i < AHEAD || Boolean(latest.current?.left?.pages.some((p) => p.key === latest.current!.keys[i]));

  const docId = ed?.docId;
  useEffect(() => {
    let open = true;
    // A file whose fields can't be read is still a form to look at.
    if (docId) pdfFormOf(docId).catch(() => null).then((f) => open && setForm(f));
    return () => {
      open = false;
    };
  }, [docId]);

  // The page on the screen first, the others behind it, one after the other.
  const key = ed?.page.key;
  const marks = ed?.pages.map((p) => `${p.key}|${p.text === undefined ? "" : p.image.uri}`);
  const wanted = marks?.join("\n");
  const ready = Boolean(ed?.page.image.uri);
  useEffect(() => {
    if (!key || !marks || !ready || form === undefined) return;
    const stop = new AbortController();
    const first = latest.current!.index;
    const order = [first, ...marks.map((_, i) => i).filter((i) => i !== first && isAhead(i))];
    void (async () => {
      for (const i of order) {
        const now = latest.current;
        const [p, mark] = [now?.pages[i], marks[i]!];
        if (stop.signal.aborted || !now || !p) return;
        if (known.current[p.key]?.mark === mark) continue;
        let r: Found;
        try {
          const lies = form?.pages.find((x) => x.key === p.key);
          const fields = form && lies ? fieldsOn(form.fields, lies, i + 1) : [];
          // Answers that stand in the file already are lifted off the picture, so that they can be changed.
          const bare = lies && isStarted(fields, i + 1) ? await form!.bare(lies, i === first).catch(() => null) : null;
          const image = bare ?? (p.image.uri ? p.image : await docs.ensurePageImage(now.docId, p.key));
          const text = bare ? printOnly(await docs.pageText(now.docId, p.key), fields, i + 1) : await now.textOf(p.key);
          const ocr = text && (text.layout ? text : withLayout(text, image));
          const page = await findOnPage({ picture: image, ocr, page: i + 1, ...(fields.length ? { fields } : {}), region: opts.region ?? "", signal: stop.signal, ahead: i !== first });
          if (stop.signal.aborted) return;
          if (page.status === "ready" && form) {
            const seen = latest.current!.keys.flatMap((k) => known.current[k]?.blanks ?? []);
            const said = (b: Blank): BlankValue => {
              const twin = twinsOf(b, seen)[0];
              return twin ? valueOf(twin, latest.current!.pages[twin.page - 1]?.layers ?? []) : bare ? heldBy(b, fields) : "";
            };
            const layers = page.blanks.flatMap((b) => (b.field === undefined ? [] : layersFor(b, said(b), { color: FIELD_INK }, formPage(image.width, image.height, page.textSize || USUAL_TEXT))));
            if (bare || layers.length > 0) latest.current!.lift(p.key, image, layers);
          }
          r = page.status === "ready" ? { mark, status: "ready", blanks: page.blanks, textSize: page.textSize || USUAL_TEXT } : { mark, status: "sideways", blanks: [], textSize: USUAL_TEXT };
        } catch (e) {
          if (stop.signal.aborted || isCancelled(e)) return;
          // Without its blanks the page can still be written on; only the one on the screen is worth a word.
          if (i === first) onError(e);
          r = { mark, status: "failed", blanks: [], textSize: USUAL_TEXT };
        }
        if (stop.signal.aborted) return;
        known.current = { ...known.current, [p.key]: r };
        setFound(known.current);
      }
    })();
    return () => stop.abort();
  }, [key, wanted, ready, form === undefined]);

  const pages = ed?.pages;
  const numbers = useMemo(() => new Map(pages?.map((p, i) => [i + 1, p.key]) ?? []), [ed?.keys.join()]);
  const blanks = useMemo(() => ed?.keys.flatMap((k) => found[k]?.blanks ?? []) ?? [], [found, ed?.keys.join()]);
  const pageOf = (p: PageDraft): FormPage => formPage(p.image.width, p.image.height, found[p.key]?.textSize ?? USUAL_TEXT);
  const draftOf = (b: Blank): PageDraft | undefined => pages?.find((p) => p.key === numbers.get(b.page));
  // Pages that did not change keep what was read from them: every key press comes through here.
  const kept = useRef(new WeakMap<readonly Layer[], { from: readonly Blank[]; values: ReadonlyMap<string, BlankValue> }>());
  const values = new Map<string, BlankValue>();
  for (const p of pages ?? []) {
    const from = found[p.key]?.blanks;
    if (!from) continue;
    let had = kept.current.get(p.layers);
    if (had?.from !== from) kept.current.set(p.layers, (had = { from, values: new Map(from.map((b) => [b.name, valueOf(b, p.layers)])) }));
    for (const [name, v] of had!.values) values.set(name, v);
  }
  // A field that shows its answer in several places asks once.
  const asked = useMemo(() => blanks.filter((b) => !b.again), [blanks]);
  const days = useMemo(() => dayBlanks(asked, opts), [asked]);
  const reads = useMemo(() => new Map(readForm(asked, opts).map((r) => [r.name, r])), [asked]);
  const open = openName === null ? null : (blanks.find((b) => b.name === openName) ?? (free?.name === openName ? free : null));

  if (!ed || !pages) return null;
  const { page } = ed;
  const here = pageOf(page);
  const state = found[page.key];
  const mine = state?.blanks ?? [];
  const read = (b: Blank): BlankValue => values.get(b.name) ?? valueOf(b, draftOf(b)?.layers ?? []);
  const lookOf = (b: Blank) => ({ color: b.field === undefined ? color : FIELD_INK });
  const leadOf = (b: Blank): Blank => (b.again ? (twinsOf(b, blanks).find((x) => !x.again) ?? b) : b);
  /** Values on their pages, in every place that shows them. */
  const put = (fills: readonly { blank: Blank; value: BlankValue }[]) => {
    const all = fills.flatMap((f) => [f, ...twinsOf(f.blank, blanks).map((blank) => ({ blank, value: f.value }))]);
    return (p: PageDraft): PageDraft => {
      const layers = all.reduce<readonly Layer[]>((l, f) => (numbers.get(f.blank.page) === p.key ? withValue(l, f.blank, f.value, lookOf(f.blank), pageOf(p), blanks) : l), p.layers);
      return layers === p.layers ? p : { ...p, layers: layers as Layer[] };
    };
  };

  const write = (b: Blank, value: BlankValue, tag?: string) => {
    ed.change(put([{ blank: b, value }]), { all: true, ...(tag ? { tag } : {}) });
    if (doubts.has(b.name)) setDoubts(new Map([...doubts].filter(([n]) => n !== b.name)));
  };
  const show = (b: Blank | null) => {
    ed.settle();
    if (b && !blanks.includes(b)) setFree(b);
    setOpen(b?.name ?? null);
    const at = b ? ed.keys.indexOf(numbers.get(b.page) ?? "") : -1;
    if (at >= 0 && at !== ed.index) ed.go(at);
    if (!b) ed.select(null);
  };
  const touch = (b: Blank) => {
    if (b.kind === "checkbox") {
      show(null);
      write(b, read(b) !== true);
    } else show(b);
  };

  const quad = (b: Blank): Hotspot["quad"] => {
    const pad = b.kind === "checkbox" ? 3 : 0;
    const [x0, y0, x1, y1] = [b.box[0] * 1000 - pad, b.box[1] * here.high - pad, b.box[2] * 1000 + pad, b.box[3] * here.high + pad];
    return [x0, y0, x1, y0, x1, y1, x0, y1];
  };
  const shown = doubts.size === 0 ? [] : blanks.flatMap((blank) => (doubts.has(blank.name) && isFilled(read(blank)) ? [{ blank, doubt: doubts.get(blank.name)! }] : []));

  return {
    status: !state ? "reading" : state.status === "sideways" ? "sideways" : mine.length > 0 ? "ready" : "none",
    more: ed.keys.some((k, i) => !found[k] && isAhead(i)),
    settled: form === null || (form !== undefined && ed.keys.every((k, i) => found[k] || !isAhead(i))),
    blanks,
    count: countBlanks(blanks, values),
    spots: mine.map((b) => ({ id: b.name, look: "line" as const, quad: quad(b), selected: b.name === openName, tone: shown.some((d) => d.blank === b) ? ("warn" as const) : isFilled(read(b)) ? ("good" as const) : ("accent" as const) })),
    valueOf: read,
    open,
    area: open && areaOf(open, here.high),
    show,
    step(by) {
      const to = neighbour(blanks, openName, by);
      if (to) show(to);
    },
    canStep: (by) => (blanks.length > 0 && !(open && !blanks.includes(open)) ? neighbour(blanks, openName, by) !== null : false),
    tap(x, y) {
      const b = blankAt(mine, x, y, here.high);
      if (b) touch(b);
      // The first tap beside a blank that is open only closes it.
      else if (open) show(null);
      else show(freeBlank(Date.now().toString(36), x, y, ed.index + 1, here));
    },
    pick(id) {
      const l = page.layers.find((x) => x.id === id);
      if (!l || !isFormLayer(id)) {
        if (open) show(null);
        ed.select(id);
        return;
      }
      const b: Blank | null = mine.find((m) => holds(m, id)) ?? (l.kind === "text" ? blankOfLayer(l, ed.index + 1, here) : null);
      if (!b) return;
      touch(b);
      // It can be moved and resized while it is open. In a field of a PDF the file says where it stands.
      if (l.kind === "text" && b.field === undefined) ed.select(id);
    },
    write: (b, value) => write(b, value, `form:${b.name}`),
    settle: ed.settle,
    sign(b, i, tint) {
      const k = numbers.get(b.page);
      ed.change((p) => (p.key === k ? putLayer({ ...p, layers: withValue(p.layers, b, false, lookOf(b), pageOf(p)) }, signatureFor(b, i, tint, pageOf(p)), { key: i.id, uri: inkUri(i) }) : p), { all: true });
    },
    apply(card) {
      const plan = planCard(asked, values, card, opts);
      setMissing(plan.missing);
      if (plan.fills.length === 0) return 0;
      show(null);
      ed.change(put(plan.fills), { all: true });
      setDoubts(new Map([...doubts, ...plan.fills.flatMap((f) => (f.doubt ? [[f.blank.name, f.doubt] as const] : []))]));
      return plan.fills.length;
    },
    choices(b, cards, me) {
      const lead = leadOf(b);
      const of = (card: ProfileCard) => cardChoices(asked.includes(lead) ? asked : [b], lead.name, card, opts);
      const has = me ? of(me) : [];
      // Where the form asks for a postal code the card has not, a name is no choice.
      const known = Boolean(reads.get(lead.name)?.asks);
      const all = (known && !has.some((c) => c.fits) ? [] : known && !isFilled(read(b)) ? has.filter((c) => c.fits) : has).map((c) => ({ value: choiceValue(b, c), text: c.value, key: c.key }));
      if (reads.get(lead.name)?.whose === "own") return all;
      return [...cards.filter((c) => c.id !== me?.id).flatMap((who) => of(who).flatMap((c) => (c.fits && c.key !== "today" ? [{ value: choiceValue(b, c), text: c.value, key: c.key, who }] : []))), ...all];
    },
    isDay: (b) => days.has(leadOf(b).name),
    day(b, iso) {
      const r = dateFor(asked, leadOf(b).name, iso, opts);
      return r && (b.units ? (r.parts ?? null) : r.value);
    },
    keys(b) {
      const asks = reads.get(leadOf(b).name)?.asks;
      return asks === "email" ? "email-address" : asks === "phone" || asks === "mobile" || asks === "homePhone" || asks === "workPhone" || asks === "fax" ? "phone-pad" : "default";
    },
    doubts: shown,
    doubtful: [...doubts],
    take: (doubtful) => setDoubts(new Map(doubtful)),
    missing,
    news(card) {
      // What the file came with may be about anybody.
      const own = blanks.filter((b) => b.field === undefined || !form || shownText(read(b)) !== shownText(heldBy(b, form.fields)));
      return newsFor(asked, new Map(own.map((b) => [b.name, read(b)])), card ?? { values: [] }, opts);
    },
    recolor: (to) =>
      ed.change(
        (p) =>
          p.layers.some((l) => isFormLayer(l.id) && !isAnswer(l))
            ? { ...p, layers: p.layers.map((l) => (!isFormLayer(l.id) || isAnswer(l) ? l : l.kind === "text" ? { ...l, color: to } : l.kind === "shape" ? { ...l, stroke: to } : l.kind === "image" ? { ...l, tint: to } : l)) }
            : p,
        { all: true },
      ),
    begun: ed.undo !== null,
    answers: form ? () => changedFields(form.fields, blanks, read) : null,
  };
}

function areaOf(b: Blank, high: number): PageArea {
  const [x0, y0, x1, y1] = [b.box[0] * 1000, b.box[1] * high, b.box[2] * 1000, b.box[3] * high];
  const w = Math.min(1000, Math.max(x1 - x0 + 60, 560));
  const h = Math.max(y1 - y0 + 60, 190);
  return [Math.max(0, Math.min(1000 - w, (x0 + x1 - w) / 2)), (y0 + y1 - h) / 2, w, h];
}
