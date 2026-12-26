/** The mistake notebook for a screen: every question in it, newest first; follows every change. */
import { useEffect, useState } from "react";
import { mistakeOf, type Mistake } from "../lib/study/mistakes.ts";
import { docs } from "../native/docs.ts";
import type { Picture } from "../native/mistakes.ts";
import { useApp } from "./app.tsx";
import { useLibraryQuery } from "./hooks.ts";

/** Null while loading. */
export function useMistakes(): Mistake[] | null {
  const { library } = useApp();
  return useLibraryQuery(async () => (library ? (await library.repo.listDocuments({ type: "mistake", sort: "captured_at" })).map(mistakeOf) : null), [library], null as Mistake[] | null);
}

export interface QuestionPictures {
  /** The question without handwriting. */
  question: Picture;
  /** As it was handed in, when that is another picture. */
  original: Picture | null;
}
const known = new Map<string, QuestionPictures>();
const markOf = (m: Mistake) => `${m.id}|${m.doc.versionNumber}`;

export async function questionPictures(m: Mistake): Promise<QuestionPictures> {
  const hit = known.get(markOf(m));
  if (hit) return hit;
  const { pages } = await docs.state(m.id);
  const of = async (i: number): Promise<Picture | null> => {
    const p = pages[i];
    if (!p) return null;
    return p.image ? { uri: docs.uri(p.image), width: p.width, height: p.height, dpi: p.dpi } : docs.ensurePageImage(m.id, p.key);
  };
  const question = await of(0);
  if (!question) throw new Error("the question has no picture");
  const made = { question, original: await of(1) };
  known.set(markOf(m), made);
  if (known.size > 300) known.delete(known.keys().next().value!);
  return made;
}

export function useQuestionPictures(m: Mistake): QuestionPictures | null {
  const mark = markOf(m);
  const [got, setGot] = useState<{ mark: string; pictures: QuestionPictures } | null>(() => (known.has(mark) ? { mark, pictures: known.get(mark)! } : null));
  useEffect(() => {
    let alive = true;
    void questionPictures(m).then((pictures) => alive && setGot({ mark, pictures }), () => undefined);
    return () => {
      alive = false;
    };
  }, [mark]);
  return got?.mark === mark ? got.pictures : null;
}
