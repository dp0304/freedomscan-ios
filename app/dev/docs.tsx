/**
 * Hidden console for the documents API (`src/native/docs.ts`) on a device:
 *
 *   freedomscan://dev/docs?dir=<folder uri>       every step below on documents made here; they are deleted at the end
 *       &only=scan,import   just these: scan, edit, layers, import, between, long
 *       &keep=1             leave the documents in the library (their ids are logged)
 *   freedomscan://dev/docs?drop=<id,id>           delete the ones a run with keep=1 left
 *
 * `dir` holds the test files: scan1.jpg … scan3.jpg (photos of pages), signature.png and anything to
 * import (*.pdf, *.txt, *.md, *.jpg named import-…). PDFs that come out are copied to
 * `<cache>/devdocs`. Results are shown and logged as `FSDOCS {json}` lines (logcat, ReactNativeJS).
 * Opens in development builds and in release builds made with `EXPO_PUBLIC_DEV_TOOLS=1`.
 */
import type { Layer } from "@freedomscan/studio";
import { Directory, File, Paths } from "expo-file-system";
import { Redirect, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
import { basicMeta } from "../../src/lib/basic-meta.ts";
import { deleteForever } from "../../src/lib/library/documents.ts";
import { ensureFolder } from "../../src/lib/library/folders.ts";
import type { NewPage } from "../../src/lib/library/pages.ts";
import { DEFAULT_SESSION_OPTIONS } from "../../src/lib/session.ts";
import { capturePhoto, newPagesFor, renderFull } from "../../src/native/capture.ts";
import { docs } from "../../src/native/docs.ts";
import { engine } from "../../src/native/engine/index.ts";
import { deviceName } from "../../src/native/platform.ts";
import { useApp, type AppContextValue } from "../../src/state/app.tsx";
import { Button, Txt } from "../../src/ui/kit.tsx";
import { pageInset, useTheme } from "../../src/ui/theme.ts";

const DEV_TOOLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_TOOLS === "1";

export default function DocsConsole() {
  if (!DEV_TOOLS) return <Redirect href="/" />;
  return <DocsScreen />;
}

type Log = (row: Record<string, unknown>) => void;

class Run {
  readonly made: string[] = [];
  private readonly out = new Directory(Paths.cache, "devdocs");
  private pages: NewPage[] = [];
  constructor(
    private readonly app: AppContextValue,
    private readonly dir: string,
    private readonly log: Log,
  ) {
    if (this.out.exists) this.out.delete();
    this.out.create({ intermediates: true });
  }

  private async time<T>(step: string, work: () => Promise<T>, more: (r: T) => Record<string, unknown> = () => ({})): Promise<T> {
    const t = performance.now();
    try {
      const r = await work();
      this.log({ step, ms: Math.round(performance.now() - t), ...more(r) });
      return r;
    } catch (e) {
      this.log({ step, FAILED: e instanceof Error ? `${(e as { code?: string }).code ?? ""} ${e.message}` : String(e), ms: Math.round(performance.now() - t) });
      throw e;
    }
  }

  private file = (name: string) => `${this.dir}/${name}`;
  private keys = async (id: string) => (await docs.state(id)).pages.map((p) => p.key);
  private inbox = () => ensureFolder(this.app.library!.repo, this.app.library!.files, "inbox", this.app.namer, { year: new Date().getFullYear() });

  /** The finished PDF: what it says about itself, and a copy to look at outside. */
  private async pdf(id: string, name: string): Promise<void> {
    const f = await this.time(`${name}: ensurePdf`, () => docs.ensurePdf(id), (r) => ({ bytes: r.bytes, name: r.name }));
    const info = await engine.call("pdf.info", { uri: f.uri }, { lane: "bg" });
    const state = await docs.state(id);
    const record = await this.app.library!.repo.getDocument(id);
    this.log({ check: name, pagesInPdf: info.pages.length, pages: state.pages.length, version: record?.versionNumber, status: record?.fileStatus, backing: state.backing, text: record?.text.length });
    new File(f.uri).copy(new File(this.out, `${name}.pdf`), { overwrite: true });
  }

  private async create(title: string, pages: NewPage[]): Promise<string> {
    const meta = basicMeta({ title, type: "other", region: this.app.region, source: "camera", device: deviceName, pages: pages.length });
    const folder = await this.inbox();
    const res = await this.time(`create ${pages.length} pages`, () => docs.create({ meta, fileName: title, folder, pages, needsReview: false, mode: "document" }));
    this.made.push(res.record.id);
    return res.record.id;
  }

  /** Photos of pages → pages at full resolution → a document. */
  async scan(): Promise<string> {
    const photos = [1, 2, 3].map((n) => this.file(`scan${n}.jpg`));
    const shots = await this.time("3 photos → pages", async () => {
      const out = [];
      for (const uri of photos) out.push(...(await renderFull("document", DEFAULT_SESSION_OPTIONS, await capturePhoto({ uri }, "document", DEFAULT_SESSION_OPTIONS))));
      return out;
    });
    const three = newPagesFor({ mode: "document", options: DEFAULT_SESSION_OPTIONS }, shots);
    this.pages = Array.from({ length: 10 }, (_, i) => three[i % 3]!);
    const id = await this.create("Dev scan", this.pages);
    await this.pdf(id, "scan10");
    return id;
  }

  async edit(id: string): Promise<void> {
    const k = await this.keys(id);
    await this.time("reverse", () => docs.orderPages(id, [...k].reverse()));
    await this.time("rotate 2 pages", () => docs.rotatePages(id, [k[0]!, k[9]!], 90));
    await this.time("remove 3 pages", () => docs.removePages(id, k.slice(3, 6)));
    await this.time("insert 1 page", () => docs.insertPages(id, 0, [this.pages[1]!]));
    await this.pdf(id, "edited");
    const s = (await docs.sessionPage(id, k[1]!))!;
    await this.time("again from the photo", () => docs.applySessionPage(id, k[1]!, { ...s, page: { ...s.page, filter: "bw" } }));
    await this.time("undo", () => docs.undoLast(id), (r) => ({ pages: r?.pages.length }));
    this.log({ versions: (await docs.versions(id)).map((v) => [v.number, v.pages]) });
    await this.time("restore version 1", () => docs.restoreVersion(id, 1), (r) => ({ pages: r.pages.length }));
    await this.pdf(id, "restored");
  }

  async layers(id: string): Promise<void> {
    const [first, second] = await this.keys(id);
    const sig: Layer = { id: "s", kind: "image", role: "signature", asset: "sig", tint: "#1c3f94", cx: 700, cy: 1150, w: 300, h: 100, rotation: -4 };
    const note: Layer = { id: "t", kind: "text", text: "已核對 Checked", font: "sans", size: 34, weight: 700, color: "#0a7a3a", align: "left", cx: 300, cy: 120, w: 320, h: 46, rotation: 0 };
    const black: Layer = { id: "r", kind: "shape", shape: "redact", stroke: null, strokeWidth: 0, fill: "#000000", cx: 500, cy: 420, w: 620, h: 60, rotation: 0 };
    const foot: Layer = { id: "f", kind: "margin", text: "{page} / {pages}", at: "bottom-center", font: "sans", size: 20, weight: 400, color: "#444444" };
    const s = await this.time("sign", () => docs.setLayers(id, first!, { layers: [sig, note, foot], assets: { sig: this.file("signature.png") } }));
    const asset = docs.uri(s.pages[0]!.assets.sig!);
    await this.time("sign and redact", () => docs.setLayers(id, second!, { layers: [sig, black, foot], assets: { sig: asset } }));
    await this.pdf(id, "signed");
    const f = await this.time("encrypt", () => docs.encrypt(id, "secret"), (r) => ({ bytes: r.bytes }));
    new File(f.uri).copy(new File(this.out, "encrypted.pdf"), { overwrite: true });
  }

  async import(): Promise<string[]> {
    const files = new Directory(this.dir).list().filter((f): f is File => f instanceof File && f.name.startsWith("import-"));
    const ids: string[] = [];
    for (const f of files.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const [doc] = await this.time(`import ${f.name}`, () => docs.importFiles([{ uri: f.uri, name: f.name.slice(7) }], { password: async (_f, retry) => (retry ? "1234" : "0000") }), (r) => ({ pages: r[0]?.pages, title: r[0]?.title })).catch(() => []);
      if (!doc) continue;
      ids.push(doc.id);
      this.made.push(doc.id);
      await this.pdf(doc.id, doc.title);
      const s = await docs.state(doc.id);
      await this.time("last page drawn", () => docs.ensurePageImage(doc.id, s.pages[s.pages.length - 1]!.key), (r) => ({ size: `${r.width}×${r.height}` }));
      const words = await docs.pageText(doc.id, s.pages[0]!.key).catch(() => null);
      this.log({ text: words?.text.slice(0, 60), from: words?.from });
    }
    return ids;
  }

  async between(scan: string, imported: string[]): Promise<void> {
    const folder = await this.inbox();
    const own = async (name: string, work: () => Promise<{ id: string }>) => {
      const d = await this.time(name, work);
      this.made.push(d.id);
      await this.pdf(d.id, name);
      return d.id;
    };
    let pdf = scan;
    for (const id of imported) if ((await docs.state(id)).backing === "pdf" && (await this.keys(id)).length > 2) pdf = id;
    await own("merged", () => docs.merge([scan, pdf], { title: "Dev merged", folder, keepOriginals: true }));
    const twin = await own("duplicate", () => docs.duplicate(pdf, { title: "Dev twin" }));
    const k = await this.keys(twin);
    const [part] = await this.time("split", () => docs.split(twin, [k.slice(0, 2)], { titles: ["Dev part"] }));
    this.made.push(part!.id);
    await this.pdf(part!.id, "split");
    if (pdf !== scan) {
      // A signature on a page of an imported PDF: the page stays text.
      const sig: Layer = { id: "s", kind: "image", role: "signature", asset: "sig", tint: "#1c3f94", cx: 700, cy: 1150, w: 300, h: 100, rotation: -4 };
      await this.time("sign a PDF page", () => docs.setLayers(twin, k[0]!, { layers: [sig], assets: { sig: this.file("signature.png") } }));
      await this.time("turn a PDF page", () => docs.rotatePages(twin, [k[1]!], 90));
      await this.pdf(twin, "pdf signed");
    }
  }

  async long(): Promise<void> {
    const id = await this.create("Dev 30 pages", Array.from({ length: 30 }, (_, i) => this.pages[i % 10]!));
    await this.pdf(id, "thirty");
    const k = await this.keys(id);
    await this.time("reorder 30 pages", () => docs.orderPages(id, [...k].reverse()));
    await this.pdf(id, "thirty reordered");
  }

  async clean(): Promise<void> {
    for (const id of this.made) if (this.app.deps) await deleteForever(id, this.app.deps);
    this.log({ deleted: this.made.length });
  }
}

function DocsScreen() {
  const { c } = useTheme();
  const app = useApp();
  const { dir, only, keep, drop } = useLocalSearchParams<{ dir?: string; only?: string; keep?: string; drop?: string }>();
  const [lines, setLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const log: Log = (row) => {
    const s = JSON.stringify(row);
    console.log(`FSDOCS ${s}`);
    setLines((l) => [...l, s]);
  };

  const run = async () => {
    if (!dir || !app.library) return;
    setBusy(true);
    const wants = (part: string) => !only || only.split(",").includes(part);
    const r = new Run(app, dir.replace(/\/$/, ""), log);
    try {
      const scan = await r.scan();
      if (wants("edit")) await r.edit(scan);
      if (wants("layers")) await r.layers(scan);
      const imported = wants("import") || wants("between") ? await r.import() : [];
      if (wants("between")) await r.between(scan, imported);
      if (wants("long")) await r.long();
    } catch (e) {
      log({ stopped: e instanceof Error ? e.message : String(e) });
    }
    if (keep) log({ kept: r.made });
    else await r.clean().catch((e: unknown) => log({ cleaning: String(e) }));
    log({ done: true });
    setBusy(false);
  };

  useEffect(() => {
    if (started.current || !(dir || drop) || !app.library || !app.deps) return;
    started.current = true;
    if (dir) return void run();
    void (async (deps) => {
      for (const id of drop!.split(",")) await deleteForever(id, deps);
      log({ done: true, dropped: drop!.split(",").length });
    })(app.deps);
  }, [dir, drop, app.library, app.deps]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: pageInset, gap: 8 }}>
      <Stack.Screen options={{ title: "Documents" }} />
      <Button title="Run" loading={busy} disabled={!dir} onPress={() => void run()} />
      {lines.map((l, i) => (
        <Txt key={i} v="footnote" color={c.textSecondary}>
          {l}
        </Txt>
      ))}
    </ScrollView>
  );
}
