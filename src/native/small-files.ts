/**
 * Small files of the app beside the library: its settings, signatures, notes about documents. Always whole,
 * whenever the app is ended and however full the phone is. Writing empties a file before it fills it, and moving
 * onto a file deletes that one first: so the new text grows as `<name>.part`, and what it replaces steps aside
 * as `<name>.old` until the new one is in place (`WholeFiles` does the same for the library). Nothing here
 * waits, so two writes never mix.
 */
import { File } from "expo-file-system";

/** A fresh object every time: moving a file changes the one it was moved with. */
const beside = (f: File, end = ""): File => new File(f.parentDirectory, f.name + end);

/** What stands in it; null when there is none. Throws when it is there and can't be read. */
export function readSmall(file: File): string | null {
  const [f, old] = [beside(file), beside(file, ".old")];
  // A replacement that was cut off.
  if (!f.exists && old.exists) old.moveSync(beside(file));
  return f.exists ? f.textSync() : null;
}

/** Puts `text` in the place of what stands there: completely, or not at all (then it throws). */
export function writeSmall(file: File, text: string): void {
  const [f, old, part] = [beside(file), beside(file, ".old"), beside(file, ".part")];
  if (!f.parentDirectory.exists) f.parentDirectory.create({ intermediates: true, idempotent: true });
  try {
    part.create({ overwrite: true });
    part.writeSync(text);
    if (f.exists) {
      if (old.exists) old.delete();
      f.moveSync(beside(file, ".old"));
    }
    part.moveSync(beside(file));
  } catch (e) {
    lose(beside(file, ".part"));
    // Back to its name; if that fails, too, the next look at it does so.
    if (!beside(file).exists && old.exists) old.moveSync(beside(file));
    throw e;
  }
  lose(beside(file, ".old"));
}

/** The same where a full phone must not stop anybody: false means it is only kept as long as the app runs. */
export function noteSmall(file: File, text: string): boolean {
  try {
    writeSmall(file, text);
    return true;
  } catch {
    return false;
  }
}

/** Removes it, and what could bring it back. */
export function dropSmall(file: File): void {
  for (const end of [".old", ".part", ""]) lose(beside(file, end));
}

function lose(f: File): void {
  try {
    if (f.exists) f.delete();
  } catch {
    // the next writing gets it
  }
}
