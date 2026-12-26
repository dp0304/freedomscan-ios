/**
 * The mistake notebook: adding questions to it, and keeping the review dates.
 *
 *   const [cut] = await cutQuestions(uri, [{ id: "q", box }], { clean: true });
 *   await addMistake(app, { original: cut.original, clean: cut.clean, subject: "math", answer: "7" });
 */
import { mistakeFields, mistakeTitle, subjectName, type MistakeDraft, type ReviewOutcome } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { updateDocumentMeta } from "../lib/library/documents.ts";
import type { NewPage } from "../lib/library/pages.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import { mistakeOf, reviewed, withFields, type Mistake } from "../lib/study/mistakes.ts";
import type { AppContextValue } from "../state/app.tsx";
import { engine } from "./engine/index.ts";
import { writeCacheFile } from "./files.ts";
import { saveToolDocument } from "./tool-save.ts";

export interface Picture {
  uri: string;
  width: number;
  height: number;
  /** Pixels per inch at the size it was printed. */
  dpi?: number;
}
export interface Cutting {
  id: string;
  original: Picture;
  clean?: Picture;
}

/** Questions of one picture as pictures of their own; `clean`: also without the handwriting. */
export const cutQuestions = (uri: string, cuts: { id: string; box: Box }[], o: { clean?: boolean; signal?: AbortSignal; onProgress?: (f: number) => void } = {}): Promise<Cutting[]> =>
  engine.call("study.cut", { uri, cuts, clean: o.clean ?? false }, { signal: o.signal, onProgress: o.onProgress });

export type NewMistake = MistakeDraft & { original: Picture; clean?: Picture | null };

export async function addMistake(app: AppContextValue, m: NewMistake): Promise<DocumentRecord> {
  const { deps, library, i18n, locale } = app;
  if (!deps || !library) throw new Error("library is not open");
  const page = (p: Picture): NewPage => ({ uri: p.uri, width: p.width, height: p.height, dpi: p.dpi ?? 200 });
  const res = await saveToolDocument(app, {
    title: mistakeTitle(m, locale, i18n.t("aix.mis.one")),
    type: "mistake",
    folderKey: "mistakes",
    pages: m.clean ? [page(m.clean), page(m.original)] : [page(m.original)],
    source: "camera",
    ...(m.question ? { text: m.question } : {}),
  });
  const done = await updateDocumentMeta(res.record.id, { fields: mistakeFields(m, locale, new Date()) }, deps);
  app.refresh();
  await planReviews(app);
  return done;
}

export async function reviewMistake(app: AppContextValue, m: Mistake, outcome: ReviewOutcome): Promise<DocumentRecord> {
  if (!app.deps) throw new Error("library is not open");
  const doc = await updateDocumentMeta(m.id, { fields: reviewed(m, outcome, new Date()) }, app.deps);
  app.refresh();
  return doc;
}

/** Subject, reason, answer… of a question in the notebook. Its name follows while the user did not change it. */
export async function updateMistake(app: AppContextValue, id: string, patch: Omit<MistakeDraft, "cause"> & { cause?: Mistake["cause"] }): Promise<void> {
  const { deps, library, locale, i18n } = app;
  const doc = deps && library ? await library.repo.getDocument(id) : null;
  if (!deps || !doc) throw new Error("the question is gone");
  const before = mistakeOf(doc);
  const fields = withFields(doc, {
    ...(patch.subject !== undefined ? { subject: subjectName(patch.subject, locale) ?? patch.subject } : {}),
    ...(patch.points !== undefined ? { knowledgePoint: patch.points.join(", ") } : {}),
    ...("cause" in patch ? { cause: patch.cause ?? null } : {}),
    ...(patch.question !== undefined ? { question: patch.question } : {}),
    ...(patch.answer !== undefined ? { answer: patch.answer } : {}),
    ...(patch.explanation !== undefined ? { explanation: patch.explanation } : {}),
  });
  const name = (m: MistakeDraft) => mistakeTitle(m, locale, i18n.t("aix.mis.one"));
  const old = name({ subject: before.subject, points: before.points, question: before.question });
  const now = name({ subject: patch.subject ?? before.subject, points: patch.points ?? before.points, question: patch.question ?? before.question });
  await updateDocumentMeta(id, { fields, ...(now !== old && doc.title.startsWith(old) ? { title: now } : {}) }, deps);
  app.refresh();
}

/** The next reminders, after review dates changed. */
export const planReviews = (app: AppContextValue): Promise<void> => app.syncReminders().catch(() => undefined);

/** A typed question as a picture: set like a page, cut where the writing ends. */
export async function questionPicture(text: string): Promise<Picture> {
  const uri = await writeCacheFile(text, "study", "question.txt");
  const [page] = await engine.call("text.pages", { uri, title: "", markdown: false });
  if (!page) throw new Error("no text");
  const { blocks } = await engine.call("study.blocks", { uri: page.uri });
  const end = blocks.length ? Math.max(...blocks.map((b) => b[3])) : 0.3;
  const [cut] = await cutQuestions(page.uri, [{ id: "q", box: [0, 0, 1, Math.min(1, end + 0.05)] }]);
  return cut!.original;
}
