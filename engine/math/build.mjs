// The page that shows set formulas, assets/engine/formulas.html: KaTeX's style with its fonts inside,
// and the few lines that take the text. The setting itself happens in the engine (engine/src/math).
//   node engine/math/build.mjs
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pageOf } from "../page.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const katex = dirname(createRequire(resolve(root, "engine/src/math/tasks.ts")).resolve("katex/package.json"));

let css = await readFile(resolve(katex, "dist/katex.min.css"), "utf8");
// Every WebView we meet reads woff2; the other two formats would only be larger.
css = css.replace(/,url\([^)]*\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, "");
for (const m of new Set(css.match(/url\(fonts\/[^)]+\.woff2\)/g))) {
  const font = await readFile(resolve(katex, "dist", m.slice(4, -1)));
  css = css.replaceAll(m, `url(data:font/woff2;base64,${font.toString("base64")})`);
}
if (/url\((?!data:)/.test(css)) throw new Error("a font of KaTeX is not inlined");
const own = (await build({ entryPoints: [resolve(root, "engine/math/page.css")], write: false, minify: true, logLevel: "warning" })).outputFiles[0].text;
const js = (await build({ entryPoints: [resolve(root, "engine/math/page.ts")], write: false, bundle: true, format: "iife", minify: true, target: ["chrome91", "safari16.4"], logLevel: "warning" })).outputFiles[0].text;
// Nothing the page shows can load or run anything.
const html = pageOf({
  title: "Freedomscan formulas",
  viewport: ",maximum-scale=1,user-scalable=no",
  head: `<style id="katex">${css}</style><style>${own}</style>`,
  body: `<main id="m"></main>`,
  js,
});
const out = resolve(root, "assets/engine/formulas.html");
await mkdir(dirname(out), { recursive: true });
await writeFile(out, html);
console.log(`formulas.html ${(html.length / 1024).toFixed(0)} KB`);
