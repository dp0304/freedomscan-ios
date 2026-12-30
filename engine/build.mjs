// Bundles engine/src for the app, into assets/engine:
//   engine.html   the page and its workers, loaded at start
//   pdf.bin       everything about PDF (pdf-lib, pdf.js): a script the engine runs when it is first needed
//   compose.bin   templates and composed pages, likewise
//   ocr.bin       reads text: order, paragraphs and tables from what the networks in the app see
//   math.bin      sets formulas (KaTeX); formulas.html is the page that shows them
//   mt.bin        translates on the phone (its networks are downloaded by the app)
//   pdfdata.bin   character maps, standard fonts and decoders for pdf.js, read when a file needs them
//   imaging.bin   the work on pictures, compiled from Rust (WebAssembly, made in the main repository)
//   node engine/build.mjs            production (minified)
//   node engine/build.mjs --dev      readable, with inline source map
//   node engine/build.mjs --stats    what takes the space
import { build } from "esbuild";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pageOf } from "./page.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dev = process.argv.includes("--dev");
const stats = process.argv.includes("--stats");
const out = resolve(root, "assets/engine");
await mkdir(out, { recursive: true });

async function bundle(entry) {
  const res = await build({
    entryPoints: [resolve(root, entry)],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["chrome91", "safari16.4"],
    minify: !dev,
    sourcemap: dev ? "inline" : false,
    legalComments: "none",
    charset: "utf8",
    define: { "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production"), "import.meta.url": '"file:///"' },
    loader: { ".wasm": "binary", ".bin": "binary" },
    logLevel: "warning",
    metafile: true,
  });
  const inputs = Object.entries(Object.values(res.metafile.outputs)[0].inputs)
    .map(([f, v]) => [f, v.bytesInOutput])
    .sort((a, b) => b[1] - a[1]);
  return { js: res.outputFiles[0].text, inputs };
}

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
function report(name, bytes, inputs = []) {
  console.log(`${name} ${kb(bytes)}`);
  if (stats) for (const [f, b] of inputs.slice(0, 12)) console.log(`  ${kb(b)}  ${f}`);
}

const page = await bundle("engine/src/index.ts");
const html = pageOf({ title: "Freedomscan engine", may: ["files", "parts"], js: page.js });
await writeFile(resolve(out, "engine.html"), html);
report("engine.html", html.length, page.inputs);

// Parts named in `engine/src/registry.ts` (`tasksIn`); the app hands them out in `src/native/engine/files.ts`.
for (const part of ["pdf", "compose", "ocr", "math", "mt"]) {
  const { js: code, inputs } = await bundle(`engine/src/${part}/index.ts`);
  await writeFile(resolve(out, `${part}.bin`), code);
  report(`${part}.bin`, Buffer.byteLength(code), inputs);
}

// One file: length of the index (4 bytes, little endian), the index as JSON, the files.
const pdfjs = dirname(createRequire(resolve(root, "engine/src/pdf/pdfjs.ts")).resolve("pdfjs-dist/package.json"));
const files = [
  ...(await readdir(resolve(pdfjs, "cmaps"))).filter((f) => f.endsWith(".bcmap")).map((f) => `cmaps/${f}`),
  ...(await readdir(resolve(pdfjs, "standard_fonts"))).filter((f) => /\.(pfb|ttf)$/.test(f)).map((f) => `standard_fonts/${f}`),
  "wasm/jbig2.wasm",
  "wasm/openjpeg.wasm",
];
const index = {};
const parts = [];
let at = 0;
for (const f of files.sort()) {
  const bytes = await readFile(resolve(pdfjs, f));
  index[f.slice(f.indexOf("/") + 1)] = [at, bytes.length];
  parts.push(bytes);
  at += bytes.length;
}
const head = Buffer.from(JSON.stringify(index));
const size = Buffer.alloc(4);
size.writeUInt32LE(head.length);
const data = Buffer.concat([size, head, ...parts]);
await writeFile(resolve(out, "pdfdata.bin"), data);
report("pdfdata.bin", data.length);

const wasm = await readFile(createRequire(resolve(root, "engine/src/index.ts")).resolve("@freedomscan/imaging/native.wasm"));
await writeFile(resolve(out, "imaging.bin"), wasm);
report("imaging.bin", wasm.length);

// The page editor's canvas: a page of its own.
await import("./stage/build.mjs");
// The page for text with formulas.
await import("./math/build.mjs");

// A release build for Android makes one resource of a file's path without its ending: two files that
// differ only there stop the build, and only that one (a development build never packs them).
const names = new Map();
for (const f of (await readdir(resolve(root, "assets"), { recursive: true, withFileTypes: true })).filter((f) => f.isFile())) {
  const path = resolve(f.parentPath, f.name);
  const name = path.replace(/\.[^./]+$/, "").toLowerCase().replace(/[^a-z0-9_/]/g, "");
  if (names.has(name)) throw new Error(`${path} and ${names.get(name)} need different names`);
  names.set(name, path);
}
