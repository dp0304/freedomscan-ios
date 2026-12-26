/** Translates on the phone, with the networks the app has downloaded (`src/native/translate-models.ts`). */
import { createTranslator, Model, type Pack, type Packed, type Translated } from "@freedomscan/translate";
import { EngineFailure, readBytes, type Task } from "../runtime.ts";

/** The files of a pack on the phone, and how large they are unpacked. */
export type PackFiles = readonly { name: "network" | "source" | "target"; uri: string; size: number }[];

/** A network takes 45 MB: it goes when nobody has asked for a while. */
const REST = 90_000;
const models = new Map<string, Promise<Model>>();
let sleep: ReturnType<typeof setTimeout> | undefined;

async function open(pack: Pack, files: PackFiles): Promise<Model> {
  const packed = async (name: string): Promise<Packed | undefined> => {
    const f = files.find((x) => x.name === name);
    return f && { data: await readBytes(f.uri), size: f.size };
  };
  const [network, source, target] = [await packed("network"), await packed("source"), await packed("target")];
  if (!network || !source) throw new EngineFailure("damaged", `${pack} is not complete`);
  return Model.load({ network, source, ...(target ? { target } : {}) }, !/-(?:zh|ja|ko)$/.test(pack));
}

export interface MtParams {
  blocks: readonly { id: string; text: string }[];
  to: string;
  /** Chosen by hand; missing: found out block by block. */
  from?: string;
  /** What most of the paper seems to be in. */
  likely?: string;
  packs: Partial<Record<Pack, PackFiles>>;
}

export const mtTasks = {
  /** Blocks that are done come one by one, as JSON in the note of the progress. */
  "mt.translate": async (p: MtParams, ctx): Promise<Translated[]> => {
    clearTimeout(sleep);
    const translator = createTranslator(async (pack) => {
      const files = p.packs[pack];
      if (!files) return null;
      let m = models.get(pack);
      if (!m) {
        m = open(pack, files);
        models.set(pack, m);
        m.catch(() => models.delete(pack));
      }
      return m;
    });
    let share = 0;
    try {
      return await translator.translate(p.blocks, {
        to: p.to,
        ...(p.from ? { from: p.from } : {}),
        ...(p.likely ? { likely: p.likely } : {}),
        signal: ctx.signal,
        onProgress: (v) => (share = v),
        onPart: (said) => ctx.progress(share, JSON.stringify(said)),
      });
    } catch (e) {
      if (ctx.signal.aborted) throw new EngineFailure("cancelled");
      throw e;
    } finally {
      clearTimeout(sleep);
      sleep = setTimeout(() => models.clear(), REST);
    }
  },
} satisfies Record<string, Task<never, unknown>>;

export type MtTasks = typeof mtTasks;
