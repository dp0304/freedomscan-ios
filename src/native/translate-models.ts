/**
 * Translation on the phone: a pack per direction, downloaded once, used by the engine (`engine/src/mt`).
 * Networks by Mozilla (Firefox Translations, MPL-2.0); other languages than English meet in English.
 */
import { filesOf, packs, route, type Pack } from "@freedomscan/translate/models";
import { registerTranslator, type Said } from "../lib/translate/engine.ts";
import { engine, isCancelled } from "./engine/index.ts";
import { filePack, offlineModels, packUri } from "./models.ts";

const idOf = (pack: Pack): string => `mt-${pack}`;
const fileOf = (name: string): string => `${name}.zst`;

offlineModels.register(
  ...packs.map((pack) =>
    filePack({ id: idOf(pack), group: "translate", label: `tl.pack.${pack}`, desc: "tl.pack.d", files: filesOf(pack).map((f) => ({ urls: [f.url], name: fileOf(f.name), bytes: f.bytes, sha256: f.sha256 })) }),
  ),
);

registerTranslator({
  id: "phone",
  offline: true,
  can: (from, to) => from !== undefined && route(from, to) !== null,
  needs: (from, to) => (route(from, to) ?? []).map(idOf),
  async translate(pieces, o) {
    // Whatever is on the phone: a page may have a line in another language.
    const here = packs.flatMap((pack) => {
      const files = filesOf(pack).map((f) => ({ name: f.name, uri: packUri(idOf(pack), fileOf(f.name)), size: f.size }));
      return files.every((f) => f.uri !== null) ? [[pack, files as { name: (typeof files)[number]["name"]; uri: string; size: number }[]] as const] : [];
    });
    const said: Said[] = [];
    try {
      return await engine.call(
        "mt.translate",
        { blocks: pieces.map(({ id, text }) => ({ id, text })), to: o.to, ...(o.from ? { from: o.from } : {}), ...(o.likely ? { likely: o.likely } : {}), packs: Object.fromEntries(here) },
        {
          lane: "bg",
          signal: o.signal,
          onProgress: (_, note) => {
            if (!note) return;
            said.push(JSON.parse(note) as Said);
            o.onPart?.([...said]);
          },
        },
      );
    } catch (e) {
      if (isCancelled(e)) return null;
      throw e;
    }
  },
});
