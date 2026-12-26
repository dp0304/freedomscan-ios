/**
 * What happens with marked pages: wrong questions go into the mistake notebook, the page with its
 * marks becomes a document of its own.
 */
import type { DocumentRecord } from "../lib/library/types.ts";
import { markLayers, type Mark } from "../lib/study/marks.ts";
import type { AppContextValue } from "../state/app.tsx";
import { docs, type DocState } from "./docs.ts";
import { addMistake, cutQuestions } from "./mistakes.ts";

/** `done` is called for every question that is in the notebook. */
export async function addWrong(app: AppContextValue, doc: DocumentRecord, state: DocState, marks: readonly Mark[], o: { signal?: AbortSignal; onProgress?: (f: number) => void; done?: (id: string) => void } = {}): Promise<number> {
  const mine = doc.meta.fields.find((f) => f.key === "subject")?.value;
  const subject = typeof mine === "string" ? mine : "";
  const boxed = marks.filter((m) => m.box);
  let n = 0;
  for (const [i, page] of state.pages.entries()) {
    const here = boxed.filter((m) => m.key === page.key);
    if (here.length === 0) continue;
    const { uri } = await docs.ensurePageImage(doc.id, page.key);
    const cuts = await cutQuestions(uri, here.map((m) => ({ id: m.id, box: m.box! })), { clean: true, signal: o.signal });
    for (const m of here) {
      o.signal?.throwIfAborted();
      const cut = cuts.find((c) => c.id === m.id);
      if (!cut) continue;
      await addMistake(app, {
        original: cut.original,
        clean: cut.clean,
        subject: m.subject || subject,
        question: m.question,
        answer: m.correct ?? "",
        explanation: m.explanation ?? "",
        source: state.pages.length > 1 ? `${doc.title} · ${app.t("aix.page", { page: i + 1 })}` : doc.title,
      });
      o.done?.(m.id);
      o.onProgress?.(++n / boxed.length);
    }
  }
  return n;
}

export async function saveMarked(app: AppContextValue, doc: DocumentRecord, state: DocState, marks: readonly Mark[], o: { title: string; score?: string }): Promise<DocumentRecord> {
  const copy = await docs.duplicate(doc.id, { title: o.title });
  const maru = app.locale === "ja";
  await docs.beginEdit(copy.id);
  try {
    const pages = (await docs.state(copy.id)).pages;
    let score = o.score;
    for (const [i, from] of state.pages.entries()) {
      const page = pages[i];
      const here = marks.filter((m) => m.key === from.key);
      if (!page || here.length === 0) continue;
      // The score stands on the first page that has marks, like on a paper that is handed back.
      const layers = markLayers(here, page.width / Math.max(1, page.height), { maru, ...(score ? { score } : {}) });
      score = undefined;
      await docs.setLayers(copy.id, page.key, { layers: [...page.layers, ...layers], assets: Object.fromEntries(Object.entries(page.assets).map(([k, path]) => [k, docs.uri(path)])) });
    }
  } finally {
    await docs.endEdit(copy.id);
  }
  app.refresh();
  return copy;
}
