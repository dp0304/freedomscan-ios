/**
 * Runs assets/engine/engine.html in a desktop browser with a stand-in for the app: files are read
 * from and written to disk. For tests, benchmarks and development without a phone.
 *
 *   const e = await startEngine({ browser: "chrome" | "webkit", out: "/tmp/dir" });
 *   const { pages } = await e.call("capture.photo", { uri: e.uri("/abs/photo.jpg"), … });
 *   await e.close();
 *
 * CLI: node engine/test/harness.mjs capture.photo '{"uri":"file:///…"}' [--lane bg] [--webkit]
 */
import { mkdir, mkdtemp, writeFile, appendFile, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, webkit } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Handlers for `ask` requests (files, assets, native inference). Tests can replace or extend them.
 * The app's versions of the first two are in `src/native/engine/files.ts`.
 */
export const askHandlers = {
  /** Uri of a part or data file that was built next to engine.html. */
  asset: ({ name }, _body, at) => at.uri(join(root, "assets/engine", `${name}.bin`)),
  /** Changes whenever the file does. */
  "file.stamp": async ({ uri }, _body, at) => {
    const f = await stat(at.path(uri));
    return `${f.size}-${f.mtimeMs}`;
  },
  /** Add a file, or the part between `start` and `end`, to one in the output folder. */
  async "file.append"({ name, from, start = 0, end }, _body, at) {
    const all = await readFile(at.path(from));
    const bytes = all.subarray(start, end);
    await appendFile(join(at.dir, name), bytes);
    return { uri: at.uri(join(at.dir, name)), bytes: bytes.length, size: all.length };
  },
};

/** WebKit's file pages can't read other files: there, everything comes from this made-up host. */
const HOST = "https://fs.local";

export async function startEngine({ browser = "chrome", out, quiet = false, asks = {} } = {}) {
  const dir = resolve(out ?? (await mkdtemp(join(tmpdir(), "fs-engine-"))));
  const uri = (path) => (browser === "webkit" ? HOST + pathToFileURL(resolve(path)).pathname : pathToFileURL(resolve(path)).href);
  const path = (u) => fileURLToPath(u.startsWith(HOST) ? `file://${u.slice(HOST.length)}` : u);
  await mkdir(dir, { recursive: true });
  const b =
    browser === "webkit"
      ? await webkit.launch()
      : await chromium.launch({ channel: "chrome", args: ["--allow-file-access-from-files", "--disable-web-security"] });
  const page = await b.newPage();
  if (browser === "webkit")
    await page.route(`${HOST}/**`, async (r) => {
      const f = path(r.request().url());
      let body = await readFile(f).catch(() => null);
      // The engine may read files only: for this browser its files are on the made-up host.
      if (body && f.endsWith(".html")) body = body.toString("utf8").replaceAll("file: blob: data:", `${HOST} blob: data:`);
      await r.fulfill(body ? { body, contentType: f.endsWith(".html") ? "text/html" : "application/octet-stream" } : { status: 404 });
    });
  const calls = new Map();
  let ready;
  const isReady = new Promise((r) => (ready = r));
  const handlers = { ...askHandlers, ...asks };
  const reply = (m) => page.evaluate((s) => window.__fs(s), JSON.stringify(m));

  await page.exposeFunction("__toApp", async (s) => {
    const nl = s.indexOf("\n");
    const head = JSON.parse(nl < 0 ? s : s.slice(0, nl));
    const body = nl < 0 ? null : s.slice(nl + 1);
    switch (head.k) {
      case "ready":
        ready(head);
        return;
      case "log":
        if (!quiet) console.log("[engine]", head.s);
        return;
      case "prog":
        calls.get(head.id)?.onProgress?.(head.f, head.n);
        return;
      case "done":
        calls.get(head.id)?.resolve({ value: head.v, ms: head.ms });
        calls.delete(head.id);
        return;
      case "fail":
        calls.get(head.id)?.reject(Object.assign(new Error(head.e.message), { code: head.e.code }));
        calls.delete(head.id);
        return;
      case "write": {
        const f = join(dir, head.name);
        const bytes = Buffer.from(body ?? "", "base64");
        await (head.append ? appendFile(f, bytes) : writeFile(f, bytes));
        await reply({ k: "io", id: head.id, ok: true, v: uri(f) });
        return;
      }
      case "ask":
        try {
          const h = handlers[head.what];
          if (!h) throw new Error(`no handler for ${head.what}`);
          const v = await h(head.p, body ? Buffer.from(body, "base64") : null, { dir, uri, path });
          await reply({ k: "io", id: head.id, ok: true, v });
        } catch (e) {
          await reply({ k: "io", id: head.id, ok: false, e: { message: e.message, code: e.code } });
        }
    }
  });
  await page.addInitScript(() => {
    window.ReactNativeWebView = { postMessage: (s) => void window.__toApp(s) };
  });
  page.on("console", (m) => !quiet && console.log(`[page:${m.type()}]`, m.text()));
  page.on("pageerror", (e) => console.error("[page error]", e.message));
  await page.goto(uri(join(root, "assets/engine/engine.html")));
  const info = await isReady;

  let next = 1;
  return {
    info,
    dir,
    page,
    uri,
    /** File behind a uri the engine gave back. */
    path,
    /** Resolves to the task's value; `callTimed` also gives the engine's own milliseconds. */
    async call(method, params, opts = {}) {
      return (await this.callTimed(method, params, opts)).value;
    },
    callTimed(method, params, { lane = "ui", onProgress } = {}) {
      const id = next++;
      return new Promise((res, rej) => {
        calls.set(id, { resolve: res, reject: rej, onProgress });
        void reply({ k: "call", id, m: method, p: params, lane });
      });
    },
    close: () => b.close(),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (n) => (args.includes(n) ? args.splice(args.indexOf(n), 1).length > 0 : false);
  const opt = (n) => (args.includes(n) ? args.splice(args.indexOf(n), 2)[1] : undefined);
  const lane = opt("--lane") ?? "ui";
  const out = opt("--out");
  const useWebkit = flag("--webkit");
  const [method, json] = args;
  const e = await startEngine({ browser: useWebkit ? "webkit" : "chrome", out });
  try {
    const { value, ms } = await e.callTimed(method, JSON.parse(json ?? "null"), { lane, onProgress: (f, n) => console.log(`${Math.round(f * 100)}%`, n ?? "") });
    console.log(JSON.stringify(value, null, 2));
    console.log(`${ms} ms, files in ${e.dir}`);
  } finally {
    await e.close();
  }
}
