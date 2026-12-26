/** The phone's page for the computer while a screen shows it: keeps its files up to date, takes in what arrives. */
import { File } from "expo-file-system";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { docThumbUri } from "../lib/library/pages.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import { onlineOnly } from "../lib/network.ts";
import { canImport, transferSession, type Received, type TransferState } from "../lib/transfer.ts";
import { mimeOf } from "../native/deliver.ts";
import { docs } from "../native/docs.ts";
import { cacheFile } from "../native/files.ts";
import { openServer, type OfferedFile } from "../native/fs-share.ts";
import { organizer } from "../native/organize.ts";
import { deviceName } from "../native/platform.ts";
import { useApp } from "./app.tsx";
import { useLibraryQuery } from "./hooks.ts";

type Password = (file: { name: string }, retry: boolean) => Promise<string | null>;
interface Screen {
  password: Password;
  refresh: () => void;
}

/** The one on top asks for passwords. */
const screens: Screen[] = [];
/** Finished PDFs by document. */
const made = new Map<string, { uri: string; name: string }>();

const session = transferSession({
  // A page in the Wi-Fi is not "offline" either.
  open: onlineOnly((onEvent) => openServer({ files: [], phone: deviceName, onEvent })),
  take: async ({ id, name, uri }) => {
    try {
      const refresh = screens.at(-1)?.refresh;
      const [doc] = canImport(name) ? await docs.importFiles([{ uri, name, mime: mimeOf(name) }], { password: (f, retry) => screens.at(-1)?.password(f, retry) ?? Promise.resolve(null) }) : [];
      if (doc) {
        await organizer.add(doc.id, { mode: "document", title: true, folder: false, type: false });
        refresh?.();
        return { docId: doc.id };
      }
    } catch {
      // Whatever is wrong with it, the file itself has arrived.
    }
    // The next server empties the inbox; this one still waits to be saved.
    const file = new File(uri);
    await file.move(cacheFile("received", String(id), file.name), { overwrite: true });
    return { uri: file.uri };
  },
});

export interface Transfer extends TransferState {
  /** Documents for the computer. */
  docs: DocumentRecord[];
  chosen: readonly string[];
  choose(change: (ids: readonly string[]) => readonly string[]): void;
  /** No other screen shows it: leaving this one closes the page. */
  last: boolean;
  /** Start again after it closed by itself. */
  restart(): void;
  /** Somebody uses the screen. */
  touch(): void;
  forget(id: number): void;
}

export function useTransfer(password: Password): Transfer {
  const { t, library, refresh } = useApp();
  const { state, chosen, screens: count } = useSyncExternalStore(session.subscribe, session.get);
  const files = useLibraryQuery(async () => (library ? (await Promise.all(chosen.map((id) => library.repo.getDocument(id)))).filter((d): d is DocumentRecord => d !== null && !d.trashedAt) : []), [library, chosen.join()], [] as DocumentRecord[]);

  const screen = useRef<Screen>({ password, refresh });
  Object.assign(screen.current, { password, refresh });
  useEffect(() => {
    const me = screen.current;
    screens.push(me);
    const leave = session.join();
    return () => {
      screens.splice(screens.indexOf(me), 1);
      leave();
      if (screens.length === 0) made.clear();
    };
  }, []);

  const open = state.phase === "open";
  const key = files.map((d) => `${d.id}@${d.versionNumber}@${d.fileName}`).join();
  useEffect(() => {
    if (!open || !library) return;
    let alive = true;
    const offer = () =>
      session.offer(
        files.map((d): OfferedFile => {
          const file = made.get(d.id);
          return { key: d.id, uri: file?.uri ?? "", name: file?.name ?? d.fileName, mime: "application/pdf", detail: t("common.pages", { count: d.pages }), thumb: docThumbUri(library.files, d) ?? "" };
        }),
      );
    offer();
    void (async () => {
      // One after the other: a PDF that is still being written takes its time.
      for (const d of files) {
        const file = await docs.ensurePdf(d.id).catch(() => null);
        if (!alive) return;
        if (!file || (made.get(d.id)?.uri === file.uri && made.get(d.id)?.name === file.name)) continue;
        made.set(d.id, { uri: file.uri, name: file.name });
        offer();
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, key, library]);

  return { ...state, docs: files, chosen, choose: (change) => (screens.includes(screen.current) ? session.choose(change) : undefined), last: count <= 1, restart: session.restart, touch: session.touch, forget: session.forget };
}

export type { Received };
