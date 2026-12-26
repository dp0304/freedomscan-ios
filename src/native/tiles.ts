/**
 * Small pictures of the templates, drawn once by the engine and kept as files. The ones on screen
 * come first, one after the other, so the gallery fills while people already look at it.
 */
import { Directory, File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";

/** Goes up when the designs change. */
const EDITION = 1;
const folder = new Directory(Paths.cache, "tiles");

type Job = { key: string; make: () => Promise<{ uri: string }>; tell: Set<(uri: string) => void> };
const known = new Map<string, string>();
const queue: Job[] = [];
let running = false;

const fileFor = (key: string, ext: string): File => new File(folder, `${key.replace(/[^\w.-]+/g, "_")}.${EDITION}.${ext}`);

function saved(key: string): string | null {
  const k = known.get(key);
  if (k) return k;
  for (const ext of ["jpg", "png"]) {
    const f = fileFor(key, ext);
    if (f.exists) {
      known.set(key, f.uri);
      return f.uri;
    }
  }
  return null;
}

async function work(): Promise<void> {
  if (running) return;
  running = true;
  folder.create({ intermediates: true, idempotent: true });
  while (queue.length > 0) {
    const job = queue.shift() as Job;
    if (job.tell.size === 0) continue;
    try {
      const { uri } = await job.make();
      const to = fileFor(job.key, /\.png$/i.test(uri) ? "png" : "jpg");
      if (to.exists) to.delete();
      await new File(uri).move(to);
      known.set(job.key, to.uri);
      for (const tell of job.tell) tell(to.uri);
    } catch {
      // The tile stays plain; the next visit tries again.
    }
  }
  running = false;
}

/** File of the tile, or null until it is drawn. `make` gives a picture the tile may keep. */
export function useTile(key: string, make: () => Promise<{ uri: string }>): string | null {
  const [uri, setUri] = useState<string | null>(() => saved(key));
  useEffect(() => {
    const have = saved(key);
    setUri(have);
    if (have) return;
    let job = queue.find((j) => j.key === key);
    if (!job) queue.push((job = { key, make, tell: new Set() }));
    job.tell.add(setUri);
    void work();
    return () => {
      job.tell.delete(setUri);
    };
  }, [key]);
  return uri;
}
