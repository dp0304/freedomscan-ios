/**
 * Who reads formulas. The screen knows only this: pictures in, LaTeX out. It is the user's own AI
 * account, or the model on the phone, which registers itself in `src/native/formula-model.ts` with
 *
 *   offlineModels.register(filePack({ id: "formula", group: "formula", … }));      // src/native/models.ts
 *   registerFormulaReader({ id: "formula", offline: true, single: true, read: … });
 *
 * and is used as soon as it is there. Nothing on the screen mentions models that don't exist.
 */
export interface FormulaPicture {
  uri: string;
  width: number;
  height: number;
}
export interface ReadFormula {
  /** Index of its picture; one picture can show several formulas, or none. */
  picture: number;
  /** LaTeX without dollar signs. */
  tex: string;
  /** Most likely right, but worth a look at the picture. */
  doubt?: boolean;
}

export interface FormulaReader {
  id: string;
  /** Nothing leaves the phone. */
  offline: boolean;
  /** Every picture has to show one formula: it can't look for them on a page. What it can't read well is left out. */
  single?: boolean;
  /** Null: the user said no or stopped it. `onPart`: everything known so far, again and again. */
  read(pictures: readonly FormulaPicture[], o: { signal: AbortSignal; onPart?: (found: readonly ReadFormula[]) => void }): Promise<readonly ReadFormula[] | null>;
}

const onPhone = new Map<string, FormulaReader>();
export function registerFormulaReader(r: FormulaReader): void {
  onPhone.set(r.id, r);
}

/** `ready`: the model with this id is on the phone. What is private stays there when it can. */
export function chooseFormulaReader(o: { account: FormulaReader | null; ready: (id: string) => boolean; isPrivate: boolean }): FormulaReader | null {
  const own = [...onPhone.values()].filter((r) => o.ready(r.id));
  const list = o.isPrivate ? [...own, o.account] : [o.account, ...own];
  return list.find((r): r is FormulaReader => r !== null) ?? null;
}
