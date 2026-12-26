/**
 * The only door from the app to the network, closed in basic mode (`src/lib/network.ts`). `test/network.test.ts` sees to it
 * that nobody builds another one.
 */
import type { FetchLike } from "@freedomscan/sync";
import { fetch as expoFetch } from "expo/fetch";
import { File } from "expo-file-system";
import { onlineOnly } from "../lib/network.ts";

/** Streams, unlike the one of React Native. */
export const netFetch = onlineOnly(expoFetch);
/** React Native's own, which the backup places were built with. */
export const plainFetch: FetchLike = onlineOnly((...o: Parameters<FetchLike>) => (fetch as FetchLike)(...o));

type Task = Parameters<typeof File.createDownloadTask>;
/** A large file, with word of how far it is. */
export const netDownload = onlineOnly((...o: Task) => File.createDownloadTask(...o).downloadAsync());

type Whole = Parameters<typeof File.downloadFileAsync>;
export const netFile = onlineOnly((...o: Whole) => File.downloadFileAsync(...o));
