// Bundles engine/stage into one self-contained page, assets/engine/stage.html.
//   node engine/stage/build.mjs            production (minified)
//   node engine/stage/build.mjs --dev      readable, with inline source map
//   node engine/stage/build.mjs --stats    what takes the space
import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pageOf } from "../page.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dev = process.argv.includes("--dev");

const res = await build({
  entryPoints: [resolve(root, "engine/stage/index.ts")],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: ["chrome91", "safari16.4"],
  minify: !dev,
  sourcemap: dev ? "inline" : false,
  legalComments: "none",
  charset: "utf8",
  logLevel: "warning",
  metafile: true,
});
// No `lang`: the text painter picks fonts per script, and the engine's workers, which paint the saved
// page, have no language either. Transparent until the theme is known: the app's colour shows through.
const css =
  "html,body{margin:0;height:100%;overflow:hidden;background:transparent;overscroll-behavior:none;touch-action:none;" +
  "-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}#stage{position:fixed;inset:0}";
const html = pageOf({
  title: "Freedomscan page editor",
  viewport: ",maximum-scale=1,user-scalable=no,viewport-fit=cover",
  may: ["files"],
  head: `<style>${css}</style>`,
  body: `<div id="stage"></div>`,
  js: res.outputFiles[0].text,
});
const out = resolve(root, "assets/engine/stage.html");
await mkdir(dirname(out), { recursive: true });
await writeFile(out, html);
console.log(`stage.html ${(html.length / 1024).toFixed(0)} KB`);
if (process.argv.includes("--stats")) {
  const inputs = Object.entries(Object.values(res.metafile.outputs)[0].inputs)
    .map(([f, v]) => [f, v.bytesInOutput])
    .sort((a, b) => b[1] - a[1]);
  for (const [f, b] of inputs.slice(0, 16)) console.log(`  ${(b / 1024).toFixed(1)} KB  ${f}`);
}
