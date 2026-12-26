/**
 * Who translates. The screen knows only this: pieces in, the same pieces in another language out.
 * Today it is the user's own AI account; a model on the phone registers itself with
 *
 *   offlineModels.register(filePack({ id: "mt-en-zh", group: "translate", … }));      // src/native/models.ts
 *   registerTranslator({ id: "mt-en-zh", offline: true, can: (from, to) => …, translate: … });
 *
 * and is used as soon as it is on the phone. Nothing on the screen mentions models that don't exist.
 * One that consists of several models names those a pair of languages takes (`needs`).
 */
import type { Piece } from "./page.ts";

export interface ToTranslate extends Pick<Piece, "id" | "text" | "kind"> {
  /** 1-based, when the pieces come from several pages. */
  page?: number;
}
export interface Said {
  id: string;
  text: string;
  /** Left out by the translator: `text` is the original. */
  skipped?: boolean;
}

export interface TranslateJobOptions {
  /** Codes of `languages.ts`. */
  to: string;
  /** Chosen by hand; missing: whatever stands there. */
  from?: string;
  /** What seems to stand there: the models that were asked for belong to it. */
  likely?: string;
  /** What the page is: "receipt". Short pieces are clearer then. */
  about?: string;
  signal: AbortSignal;
  /** Everything known so far, again and again. */
  onPart?: (said: readonly Said[]) => void;
}

export interface Translator {
  id: string;
  /** Nothing leaves the phone. */
  offline: boolean;
  can(from: string | undefined, to: string): boolean;
  /** Models this pair takes; missing: the one with its own id. None: it works without any. */
  needs?(from: string, to: string): readonly string[];
  /** Null: the user said no or stopped it. */
  translate(pieces: readonly ToTranslate[], o: TranslateJobOptions): Promise<readonly Said[] | null>;
}

const onPhone = new Map<string, Translator>();
export function registerTranslator(t: Translator): void {
  onPhone.set(t.id, t);
}

const needsOf = (t: Translator, from: string | undefined, to: string): readonly string[] => (t.needs && from !== undefined ? t.needs(from, to) : [t.id]);

/** `ready`: the model with this id is on the phone. What is private stays there when it can. */
export function chooseTranslator(o: { from?: string; to: string; account: Translator | null; ready: (id: string) => boolean; isPrivate: boolean }): Translator | null {
  const own = [...onPhone.values()].filter((t) => t.can(o.from, o.to) && needsOf(t, o.from, o.to).every(o.ready));
  // From one Chinese script into the other nobody has to be asked.
  const plain = own.find((t) => needsOf(t, o.from, o.to).length === 0);
  const list = plain ? [plain] : o.isPrivate ? [...own, o.account] : [o.account, ...own];
  return list.find((t): t is Translator => t !== null) ?? null;
}

/** Models that would let the phone translate this pair by itself; none when it can already, or never will. */
export function modelsFor(o: { from?: string; to: string; ready: (id: string) => boolean }): readonly string[] {
  const able = [...onPhone.values()].filter((t) => t.can(o.from, o.to)).map((t) => needsOf(t, o.from, o.to));
  return able.some((ids) => ids.every(o.ready)) ? [] : (able[0] ?? []);
}
