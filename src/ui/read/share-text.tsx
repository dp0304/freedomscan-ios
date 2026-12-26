/** The text of a page or of the whole document as a message, a text file, Word or Markdown. */
import { pageLang } from "../../lib/pictures/lang.ts";
import { fileName } from "../../lib/pictures/names.ts";
import type { DocumentRecord } from "../../lib/library/types.ts";
import { MIME } from "../../native/deliver.ts";
import { engine } from "../../native/engine/index.ts";
import { writeCacheFile } from "../../native/files.ts";
import { readPage } from "../../native/office.ts";
import { useApp } from "../../state/app.tsx";
import type { Delivery } from "../deliver.tsx";
import { ShareSheet, type ShareFormat } from "./share-sheet.tsx";

const FORMATS: readonly ShareFormat<"message" | "txt" | "docx" | "md">[] = [
  { id: "message", label: "rd.out.message", icon: "send", hue: "sky", message: true },
  { id: "txt", label: "rd.out.txt", icon: "text", hue: "violet" },
  { id: "docx", label: "rd.out.word", icon: "word", hue: "cobalt" },
  { id: "md", label: "rd.out.md", icon: "code", hue: "ink" },
];

export function ShareText({
  visible,
  onClose,
  doc,
  keys,
  at,
  textOf,
  delivery,
}: {
  visible: boolean;
  onClose: () => void;
  doc: DocumentRecord;
  /** The document's pages and the one in view. */
  keys: readonly string[];
  at: number;
  /** The text as the screen shows it; reads pages nobody has read yet. */
  textOf: (keys: readonly string[], signal: AbortSignal) => Promise<string>;
  delivery: Delivery;
}) {
  const { t, locale } = useApp();
  return (
    <ShareSheet
      visible={visible}
      onClose={onClose}
      title={t("rd.out")}
      formats={FORMATS}
      doc={doc}
      count={keys.length}
      delivery={delivery}
      art="text"
      make={async (format, scope, signal, onProgress) => {
        const chosen = scope === "page" ? [keys[at]!] : keys;
        if (format === "message") return textOf(chosen, signal);
        const name = `${fileName(scope === "page" ? `${doc.title} ${at + 1}` : doc.title)}.${format}`;
        if (format === "txt") return [{ uri: await writeCacheFile(await textOf(chosen, signal), "text", name), name, mime: MIME.txt }];
        const pages = [];
        for (const k of chosen) {
          signal.throwIfAborted();
          pages.push((await readPage(doc.id, k)).page);
        }
        const f = await engine.call("office.write", { pages, format, title: doc.title, word: "flow", sheets: "pages", ground: "none", language: pageLang(locale) }, { lane: "bg", signal, onProgress });
        return [{ uri: f.uri, name, mime: MIME[format] }];
      }}
    />
  );
}
