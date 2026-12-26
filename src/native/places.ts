/**
 * Addresses inside files that outlive an update: iOS gives the app a new folder with every one, so what is
 * written down names the place and not the folder.
 */
import { Paths } from "expo-file-system";

const PLACES: readonly [string, () => string][] = [
  ["fs-cache:", () => Paths.cache.uri],
  ["fs-docs:", () => Paths.document.uri],
];
const swap = (text: string, from: string, to: string) => text.split(from).join(to);

/** `text` with the names of the places in it … */
export const placeless = (text: string): string => PLACES.reduce((t, [mark, place]) => swap(t, place(), mark), text);
/** … and with where they are now. */
export const placed = (text: string): string => PLACES.reduce((t, [mark, place]) => swap(t, mark, place()), text);
