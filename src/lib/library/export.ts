/** "Export everything" (§7.3): every file of the user in the library, with its folders; not the system folder. */
import { SYSTEM_DIR } from "@freedomscan/schema";
import { joinPath, type FileStore } from "./files.ts";

/** Paths inside the library, sorted. */
export async function listLibraryFiles(files: Pick<FileStore, "list">): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await files.list(dir)) {
      if (dir === "" && e.name === SYSTEM_DIR) continue;
      const path = joinPath(dir, e.name);
      if (e.isDirectory) await walk(path);
      else out.push(path);
    }
  };
  await walk("");
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
