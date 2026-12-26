/**
 * Reading for the user's own server (`lib/server/reading.ts`) with what this phone has for it: its reader, the engine
 * that writes the PDF, the open library and what the sync knows about the papers.
 */
import type { Locale, RegionCode } from "@freedomscan/schema";
import { AppState } from "react-native";
import { ServerReading } from "../lib/server/reading.ts";
import type { SyncSettings } from "../lib/settings.ts";
import { fileHash } from "./digest.ts";
import { docEngine } from "./doc-engine.ts";
import { docs } from "./docs.ts";
import { engine } from "./engine/index.ts";
import { now } from "./entry.ts";
import { readUri } from "./files.ts";
import { isAvailable } from "./inference.ts";
import type { Library } from "./library.ts";
import { scriptsHere } from "./script-models.ts";
import { loginOf } from "./server-store.ts";
import { serverFetch, syncController } from "./sync.ts";

/** Null: this build can't read pictures. */
export function readerFor(target: SyncSettings, { repo, files }: Library, o: { locale: Locale; region: RegionCode; reason: string }): ServerReading | null {
  if (!isAvailable) return null;
  return new ServerReading({
    fetch: serverFetch,
    login: () => loginOf(target),
    records: () => syncController.records(target.targetId),
    repo,
    hashOf: (path) => fileHash(files.uri(path)),
    docs,
    engine: { compose: docEngine.compose, discard: docEngine.discard, papersIn: (uri) => engine.call("pdf.meta", { uri }, { lane: "bg" }), bytes: readUri },
    readers: () => scriptsHere().join("+"),
    front: () => (AppState.currentState === "active" ? now.front : null),
    sent: () => void syncController.syncNow(),
    ...o,
  });
}
