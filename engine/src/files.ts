/** Files written piece by piece: what does not fit into memory at once. */
import type { PdfSink } from "@freedomscan/pdf/compose";
import { EngineFailure, hostIo, outName } from "./runtime.ts";

/** A file in the engine's cache folder that grows. `copy` lets the app append another file, or a part of it: its bytes never come here. */
export class GrowingFile implements PdfSink {
  uri = "";
  private readonly name: string;

  constructor(stem: string, ext: string) {
    this.name = outName(stem, ext);
  }

  async write(bytes: Uint8Array): Promise<void> {
    this.uri = await hostIo().writeFile(this.name, bytes, this.uri !== "");
  }

  async copy(file: string, size: number, from = 0, to = size): Promise<void> {
    const done = (await hostIo().ask("file.append", { name: this.name, from: file, start: from, end: to })) as { uri: string; bytes: number; size: number };
    this.uri = done.uri;
    if (done.size !== size || done.bytes !== to - from) throw new EngineFailure("file_changed", "a picture changed while the PDF was written");
  }
}
