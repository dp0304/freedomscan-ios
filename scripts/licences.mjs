// Collects what the app is made of and under which licences, for the screen "Open-source licences"
// (`app/me/licences.tsx`): the packages that really end up in the app's script and in the engine, the
// native libraries (Android: what Gradle packs; iOS: the pods, listed here by hand), and what no package
// manager knows (networks, fonts, data).
//   node scripts/licences.mjs                 after a change of dependencies or networks (about 2 min)
//   node scripts/licences.mjs --map <file>    with the source map of an export that exists already
//   node scripts/licences.mjs --gradle <file> with the list of `./gradlew -q :app:dependencies --configuration releaseRuntimeClasspath`
// Writes assets/licences.bin (JSON). Android needs `android/` (npx expo prebuild) and a build made on this machine.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const main = existsSync(join(root, "freedomscan/LICENSE")) ? join(root, "freedomscan") : root;
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const read = (...p) => readFileSync(join(...p), "utf8");
const platform = JSON.parse(read(root, "app.json")).expo.platforms[0];

// ---- Licence texts: one copy each; the copyright lines stay with the package ----------------------------------

const texts = [];
const known = new Map();
/** The texts that no package brings along lie in the main repository. */
const whole = (name) => keep(read(main, "scripts/licences", `${name}.txt`));
/** Spaces and line breaks differ between copies of the same text. */
const fingerprint = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/^(?:the )?(?:mit|isc) license (?:mit )?|^all rights reserved /, "");

function keep(text) {
  const body = text.replace(/\r/g, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  const key = fingerprint(body);
  if (!key) return undefined;
  if (!known.has(key)) {
    known.set(key, texts.length);
    texts.push(body);
  }
  return known.get(key);
}

const HOLDER = /^\s*(?:[-*#]+\s*)?(?:copyright\b(?!\s+(?:notice|holder|and|owner|license|law))|\(c\)\s|©)/i;

/** A short licence (MIT, BSD, ISC …) names its holders on top: they are the package's, the rest is everybody's. */
function split(raw) {
  const lines = raw.replace(/\r/g, "").split("\n");
  if (raw.length > 6000) return { text: keep(raw) };
  const holders = lines.filter((l) => HOLDER.test(l)).map((l) => l.replace(/^[\s#*-]+/, "").replace(/\s+/g, " ").replace(/\s*<[^>]*>/g, "").trim());
  return { holders: [...new Set(holders)], text: keep(lines.filter((l) => !HOLDER.test(l)).join("\n")) };
}

const tidy = (licence) =>
  String(licence ?? "")
    .replace(/^\(|\)$/g, "")
    .replace(/^The Apache (?:Software )?License, Version 2\.0$|^Apache License(?:,)? Version 2\.0$|^Apache 2\.0$|^Apache-2$|^The Apache License, Version 2\.0$|^Apache License 2\.0$|^Apache 2$/i, "Apache-2.0")
    .replace(/^(?:The )?MIT License$/i, "MIT")
    .replace(/^(?:BSD 2-Clause|Simplified BSD) License$/i, "BSD-2-Clause")
    .replace(/^BSD License$|^BSD$/i, "BSD")
    .trim();

// ---- Packages in the app's script and in the engine -----------------------------------------------------------

/** The folder of the package a file belongs to, or undefined for our own files. */
function packageOf(file) {
  const at = file.lastIndexOf(`node_modules${sep}`);
  if (at < 0) return undefined;
  const rest = file.slice(at + 13).split(sep);
  return file.slice(0, at + 13) + (rest[0].startsWith("@") ? rest.slice(0, 2).join(sep) : rest[0]);
}

function mapFile() {
  const given = arg("--map");
  if (given) return { file: resolve(given) };
  const dir = mkdtempSync(join(tmpdir(), "freedomscan-licences-"));
  if (!existsSync(join(root, "assets/licences.bin"))) writeFileSync(join(root, "assets/licences.bin"), "{}"); // the app asks for it
  console.log("Exporting the app to see what it uses …");
  execFileSync("npx", ["expo", "export", "--platform", platform, "--source-maps", "--output-dir", dir], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  const js = join(dir, "_expo/static/js", platform);
  return { file: join(js, readdirSync(js).find((f) => f.endsWith(".map"))), dir };
}

const folders = new Set();
const { file, dir } = mapFile();
for (const s of JSON.parse(readFileSync(file, "utf8")).sources) {
  const p = s && packageOf(join(root, s));
  if (p && existsSync(join(p, "package.json"))) folders.add(realpathSync(p));
}
if (dir) rmSync(dir, { recursive: true, force: true });

const entries = ["engine/src/index.ts", ...["pdf", "compose", "ocr", "math", "mt"].map((p) => `engine/src/${p}/index.ts`), "engine/stage/index.ts", "engine/math/page.ts"];
const engine = await build({
  absWorkingDir: root,
  entryPoints: entries,
  bundle: true,
  write: false,
  outdir: "unused",
  platform: "browser",
  format: "iife",
  metafile: true,
  logLevel: "error",
  define: { "import.meta.url": '"file:///"' },
  loader: { ".wasm": "binary", ".bin": "binary" },
});
for (const f of Object.keys(engine.metafile.inputs)) {
  const p = packageOf(join(root, f));
  if (p) folders.add(realpathSync(p));
}

const code = [];
const without = [];
for (const folder of folders) {
  const p = JSON.parse(read(folder, "package.json"));
  if (!p.name || p.name.startsWith("@freedomscan/")) continue;
  const licence = tidy(typeof p.license === "string" ? p.license : (p.license?.type ?? p.licenses?.map((l) => l.type).join(" OR ")));
  const found = readdirSync(folder).find((f) => /^(?:licen[cs]e|copying)(?:[.-].*)?$/i.test(f) && !/\.(?:js|json)$/.test(f));
  const author = typeof p.author === "string" ? p.author : p.author?.name;
  const url = (typeof p.repository === "string" ? p.repository : p.repository?.url) ?? p.homepage;
  const item = { name: p.name, version: p.version, licence, url: address(url) };
  if (found) Object.assign(item, split(read(folder, found)));
  else {
    without.push(item);
    if (author) item.holders = [author.replace(/\s*[<(].*$/, "")];
  }
  code.push(item);
}

/** `git+https://…/x.git`, `github:a/b`, `a/b` → a page that opens in the browser. */
function address(url) {
  if (!url) return undefined;
  const u = url.replace(/^git\+/, "").replace(/^git:\/\//, "https://").replace(/^(?:ssh:\/\/)?git@github\.com[:/]/, "https://github.com/").replace(/^github:/, "https://github.com/").replace(/\.git(?=#|$)/, "").replace(/#.*$/, "");
  if (/^https?:\/\//.test(u)) return u.replace(/^http:\/\/github/, "https://github");
  return /^[\w.-]+\/[\w.-]+$/.test(u) ? `https://github.com/${u}` : undefined;
}

/** The parts of one project are one row, with the parts named in it. */
const PROJECT = [
  [/^(?:expo|expo-.+|@expo\/.+)$/, "Expo"], // not @expo-google-fonts, which carries the font's licence too
  [/^(?:react-native|@react-native\/.+)$/, "React Native"],
  [/^@radix-ui\//, "Radix UI"],
];
const packages = new Map();
for (const item of code) {
  const title = PROJECT.find(([re]) => re.test(item.name))?.[1];
  const key = title ?? `${item.name}@${item.version}`;
  const e = packages.get(key);
  const part = `${item.name} ${item.version}`;
  if (!e) packages.set(key, title ? { ...item, name: title, version: undefined, members: [part] } : item);
  else if (e.members && !e.members.includes(part)) {
    e.members.push(part);
    e.holders ??= item.holders;
    if (e.licence !== item.licence) throw new Error(`${part} is under ${item.licence}, the rest of ${title} under ${e.licence}: give it a row of its own`);
  }
}

// ---- Android libraries ----------------------------------------------------------------------------------------

const gradle = platform !== "android" ? "" : arg("--gradle") ? readFileSync(arg("--gradle"), "utf8") : execFileSync("./gradlew", ["-q", ":app:dependencies", "--configuration", "releaseRuntimeClasspath"], { cwd: join(root, "android"), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const artifacts = new Map();
for (const m of gradle.matchAll(/--- ([\w.-]+):([\w.-]+):(\S+)(?: -> (\S+))?([^\n]*)/g)) {
  if (m[5].includes("(c)")) continue; // a constraint, not a library
  const [group, name, version] = m[4]?.includes(":") ? m[4].split(":") : [m[1], m[2], m[4] ?? m[3]];
  if (m[4] || !artifacts.has(`${group}:${name}`)) artifacts.set(`${group}:${name}`, version);
}
const cache = join(process.env.GRADLE_USER_HOME ?? join(homedir(), ".gradle"), "caches/modules-2/files-2.1");
const tag = (xml, name) => xml.match(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`))?.[1];

function pom(group, name, version) {
  const at = join(cache, group, name, version);
  if (!existsSync(at)) return undefined;
  for (const h of readdirSync(at)) for (const f of readdirSync(join(at, h))) if (f.endsWith(".pom")) return read(at, h, f);
  return undefined;
}

function licencesOf(group, name, version, depth = 0) {
  const xml = pom(group, name, version);
  if (!xml) return undefined;
  const list = [...xml.matchAll(/<license>([\s\S]*?)<\/license>/g)].map((m) => ({ name: tidy(tag(m[1], "name")), url: tag(m[1], "url") }));
  const about = xml.replace(/<(?:dependencies|dependencyManagement|developers|scm|parent|licenses|build)>[\s\S]*?<\/\1>/g, "");
  if (list.length > 0) return { list, url: tag(about, "url") };
  const parent = xml.match(/<parent>([\s\S]*?)<\/parent>/)?.[1];
  return parent && depth < 4 ? licencesOf(tag(parent, "groupId"), tag(parent, "artifactId"), tag(parent, "version"), depth + 1) : undefined;
}

/** What belongs together is one row: nobody looks for the thirty parts of Fresco. */
const FAMILY = [
  [/^androidx\./, "AndroidX", "https://developer.android.com/jetpack/androidx"],
  [/^org\.jetbrains\.kotlinx$/, "Kotlin libraries (kotlinx)", "https://github.com/Kotlin"],
  [/^org\.jetbrains(\.kotlin)?$/, "Kotlin", "https://kotlinlang.org"],
  [/^com\.facebook\.fresco$/, "Fresco", "https://github.com/facebook/fresco"],
  [/^com\.facebook\.(react|hermes|yoga|fbjni|soloader|infer\.annotation)$/, "React Native for Android", "https://github.com/facebook/react-native"],
  [/^com\.github\.bumptech\.glide$/, "Glide", "https://github.com/bumptech/glide"],
  [/^com\.github\.penfeizhou/, "APNG4Android", "https://github.com/penfeizhou/APNG4Android"],
  [/^com\.squareup\.okhttp3$/, "OkHttp", "https://square.github.io/okhttp"],
  [/^com\.squareup\.okio$/, "Okio", "https://square.github.io/okio"],
  [/^com\.squareup\.zstd$/, "zstd-kmp", "https://github.com/square/zstd-kmp"],
  [/^io\.github\.expo/, "Expo Kotlin libraries", "https://github.com/expo/expo"],
  [/^(host\.exp\.exponent|expo\.modules\.\w+)$/, null], // the npm packages, already listed
  [/^(org\.jspecify|org\.checkerframework|javax\.inject|jakarta\.inject|com\.google\.(j2objc|errorprone|code\.findbugs|auto\.value|dagger|guava|code\.gson))$/, "Google Java libraries (Guava, Gson, Dagger, annotations)", "https://github.com/google"],
];
const PLAIN = { "androidsvg-aar": "AndroidSVG", avif: "libavif", dec: "Brotli", material: "Material Components for Android", "onnxruntime-android": "ONNX Runtime", "bolts-tasks": "Bolts", android: "ZXing-C++", "glide-transformations": "Glide Transformations", "android-image-cropper": "Android Image Cropper" };
const families = new Map();
const unknown = [];
for (const [id, version] of artifacts) {
  const [group, name] = id.split(":");
  const family = FAMILY.find(([re]) => re.test(group));
  if (family && family[1] === null) continue;
  const found = licencesOf(group, name, version);
  if (!found) unknown.push(`${id}:${version}`);
  const title = family?.[1] ?? PLAIN[name] ?? name;
  const e = families.get(title) ?? { name: title, versions: new Set(), licences: new Set(), url: family?.[2] ?? found?.url };
  e.versions.add(version);
  for (const l of found?.list ?? []) e.licences.add(l.name);
  families.set(title, e);
}

// The texts to go with the names in the POM files; they are the same everywhere.
const apache = split(read(root, "node_modules/pdfjs-dist/LICENSE")).text;
const mit = split(read(root, "node_modules/react-native/LICENSE")).text ?? code.find((i) => i.name === "react-native")?.text;
const bsd3 = keep(`Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`);
/** The two-clause licence is the same without the third. */
const bsd2 = keep(texts[bsd3].replace(/3\. Neither[^\n]*\n\n/, ""));
const byName = { "Apache-2.0": apache, MIT: mit, "BSD-3-Clause": bsd3, "BSD-2-Clause": bsd2 };

/** Whose they are, and which "BSD" it is, where the POM file doesn't say. */
const SAID = { Bolts: { licence: "BSD-3-Clause", holders: ["Copyright (c) 2013-present, Facebook, Inc. All rights reserved."] } };
const native = [...families.values()].map((e) => {
  const said = SAID[e.name];
  const licences = said ? [said.licence] : [...e.licences];
  return { name: e.name, version: e.versions.size === 1 ? [...e.versions][0] : undefined, licence: licences.join(", "), url: e.url, holders: said?.holders, text: licences.map((l) => byName[l]).filter((t) => t !== undefined) };
});
for (const i of without) i.text = byName[i.licence] ?? [];
for (const p of packages.values()) p.text ??= byName[p.licence];
native.push(
  { name: "SQLite", licence: "Public domain", url: "https://sqlite.org/copyright.html" },
  { name: "libwebp", licence: "BSD-3-Clause", url: "https://chromium.googlesource.com/webm/libwebp", holders: ["Copyright (c) 2010, Google Inc. All rights reserved."], text: bsd3 },
  { name: "Folly", licence: "Apache-2.0", url: "https://github.com/facebook/folly", text: apache },
  { name: "Boost", licence: "BSL-1.0", url: "https://www.boost.org/users/license.html", text: whole("BSL-1.0") },
  { name: "{fmt}", licence: "MIT", url: "https://github.com/fmtlib/fmt", holders: ["Copyright (c) 2012 - present, Victor Zverovich and {fmt} contributors"], text: mit },
  { name: "double-conversion", licence: "BSD-3-Clause", url: "https://github.com/google/double-conversion", holders: ["Copyright 2006-2011, the V8 project authors. All rights reserved."], text: bsd3 },
  // compiled into assets/engine/imaging.bin
  { name: "Rust standard library", licence: "MIT", url: "https://github.com/rust-lang/rust", holders: ["Copyright (c) The Rust Project Contributors"], text: mit },
  {
    name: "libm",
    licence: "MIT",
    url: "https://github.com/rust-lang/compiler-builtins",
    holders: ["Copyright (c) 2018 Jorge Aparicio", "Copyright © 2005-2020 Rich Felker, et al.", "exp, log, pow, sin, cos, tan, acos and atan: Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved. Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice is preserved."],
    text: mit,
  },
  { name: "glog", licence: "BSD-3-Clause", url: "https://github.com/google/glog", holders: ["Copyright © 2024, Google Inc. All rights reserved."], text: bsd3 },
  ...(platform === "android"
    ? [
        { name: "GIFLIB", licence: "MIT", url: "https://giflib.sourceforge.net", holders: ["The GIFLIB distribution is Copyright (c) 1997 Eric S. Raymond"], text: mit },
        { name: "libjpeg-turbo", licence: "IJG, BSD-3-Clause, zlib", url: "https://github.com/libjpeg-turbo/libjpeg-turbo", holders: ["This software is based in part on the work of the Independent JPEG Group."], text: bsd3 },
      ]
    : // `s.dependency` in the podspecs of the packages above, and what those pods bring along
      [
        { name: "dav1d", licence: "BSD-2-Clause", url: "https://code.videolan.org/videolan/dav1d", holders: ["Copyright © 2018-2025, VideoLAN and dav1d authors. All rights reserved."], text: bsd2 },
        { name: "fast_float", licence: "MIT", url: "https://github.com/fastfloat/fast_float", holders: ["Copyright (c) 2021 The fast_float authors"], text: mit },
        { name: "Hermes", licence: "MIT", url: "https://github.com/facebook/hermes", holders: ["Copyright (c) Meta Platforms, Inc. and affiliates."], text: mit },
        { name: "libavif", licence: "BSD-2-Clause", url: "https://github.com/AOMediaCodec/libavif", holders: ["Copyright 2019 Joe Drago. All rights reserved."], text: bsd2 },
        { name: "SDWebImage", licence: "MIT", url: "https://github.com/SDWebImage/SDWebImage", holders: ["Copyright (c) 2009-2020 Olivier Poitrey rs@dailymotion.com"], text: mit },
        { name: "ONNX Runtime", version: "1.28.0", licence: "MIT", url: "https://github.com/microsoft/onnxruntime", holders: ["Copyright (c) Microsoft Corporation"], text: mit }, // modules/fs-inference/ios/onnxruntime.sh
      ]),
);

// ---- What no package manager knows ----------------------------------------------------------------------------

const mpl = keep(read(root, "node_modules/lightningcss/LICENSE"));
const pdfjs = join(root, "node_modules/pdfjs-dist");
const models = [
  { name: "PP-OCRv6", note: "text", licence: "Apache-2.0", url: "https://github.com/PaddlePaddle/PaddleOCR", holders: ["Copyright (c) 2020 PaddlePaddle Authors. All Rights Reserved."], text: apache },
  { name: "PP-OCRv5 multilingual", note: "scripts", licence: "Apache-2.0", url: "https://huggingface.co/PaddlePaddle", holders: ["Copyright (c) 2020 PaddlePaddle Authors. All Rights Reserved."], text: apache },
  { name: "Freedomscan scripts", note: "guess", licence: "AGPL-3.0-only", url: "https://github.com/dp0304/freedomscan/tree/main/packages/ocr", text: keep(read(main, "LICENSE")) },
  { name: "Freedomscan handwriting", note: "handwriting", licence: "AGPL-3.0-only", url: "https://github.com/dp0304/freedomscan/tree/main/packages/vision", text: keep(read(main, "LICENSE")) },
  { name: "Pix2Text-MFR 1.0", note: "formulas", licence: "MIT", url: "https://github.com/breezedeus/Pix2Text", holders: ["Copyright (c) 2022 BreezeDeus"], text: mit },
  { name: "TrOCR", note: "formulas", licence: "MIT", url: "https://github.com/microsoft/unilm/tree/master/trocr", holders: ["Copyright (c) Microsoft Corporation"], text: mit },
  { name: "Firefox Translations", note: "translate", licence: "MPL-2.0", url: "https://github.com/mozilla/translations", holders: ["Mozilla"], text: mpl },
  { name: "YuNet", note: "faces", licence: "MIT", url: "https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet", holders: ["Copyright (c) 2020 Shiqi Yu"], text: mit },
  { name: "MODNet", note: "cutout", licence: "Apache-2.0", url: "https://github.com/ZHKKKe/MODNet", text: apache },
  { name: "ViTMatte", note: "cutout", licence: "Apache-2.0", url: "https://github.com/hustvl/ViTMatte", text: apache },
  { name: "NERVE", note: "photo", licence: "Apache-2.0", url: "https://huggingface.co/Phips/NERVE", holders: ["Philip Hofmann"], text: apache },
];
const material = [
  ...(platform === "android" ? [{ name: "Material Symbols", licence: "Apache-2.0", url: "https://github.com/google/material-design-icons", holders: ["Google"], text: apache }] : []),
  {
    name: "KaTeX fonts",
    licence: "OFL-1.1",
    url: "https://github.com/KaTeX/katex-fonts",
    holders: [
      "Copyright (c) 2009-2010, Design Science, Inc. (www.mathjax.org)",
      `Copyright (c) 2014-2018 Khan Academy (www.khanacademy.org), with Reserved Font Names ${"AMS Caligraphic Fraktur Main Math SansSerif Script Size1 Size2 Size3 Size4 Typewriter".split(" ").map((n) => `KaTeX_${n}`).join(", ")}.`,
    ],
    text: whole("OFL-1.1"),
  },
  { name: "Foxit fonts", licence: "BSD-3-Clause", url: "https://pdfium.googlesource.com/pdfium", ...split(read(pdfjs, "standard_fonts/LICENSE_FOXIT")) },
  // (its sources, as the GPL asks)
  { name: "Liberation Sans 1.07.4", licence: "GPL-2.0 + font exception", url: "https://packages.debian.org/source/bookworm/fonts-liberation", text: keep(read(pdfjs, "standard_fonts/LICENSE_LIBERATION")) },
  { name: "Adobe CMap Resources", licence: "BSD-3-Clause", url: "https://github.com/adobe-type-tools/cmap-resources", ...split(read(pdfjs, "cmaps/LICENSE")) },
  { name: "Tatoeba sentences", note: "korean", licence: "CC-BY-2.0", url: "https://tatoeba.org/en/terms_of_use", holders: ["The contributors of Tatoeba"] },
  { name: "OpenCC dictionaries", licence: "Apache-2.0", url: "https://github.com/BYVoid/OpenCC", holders: ["BYVoid and the OpenCC contributors"], text: apache },
  { name: "Unicode data (CLDR, Unihan)", licence: "Unicode-3.0", url: "https://www.unicode.org/license.txt", text: whole("Unicode-3.0") },
  { name: "OpenJPEG", licence: "BSD-2-Clause", url: "https://github.com/uclouvain/openjpeg", ...(existsSync(join(pdfjs, "wasm/LICENSE_OPENJPEG")) ? split(read(pdfjs, "wasm/LICENSE_OPENJPEG")) : {}) },
  { name: "PDFium JBIG2", licence: "BSD-3-Clause", url: "https://pdfium.googlesource.com/pdfium", ...(existsSync(join(pdfjs, "wasm/LICENSE_JBIG2")) ? split(read(pdfjs, "wasm/LICENSE_JBIG2")) : { text: bsd3 }) },
];

// ---- Write ----------------------------------------------------------------------------------------------------

const names = new Intl.Collator("en", { sensitivity: "base", ignorePunctuation: true });
for (const p of packages.values()) p.members?.sort(names.compare);
const sorted = (list) => list.sort((a, b) => names.compare(a.name, b.name) || names.compare(a.version ?? "", b.version ?? ""));
const own = keep(read(main, "LICENSE"));
const out = { own, groups: [{ id: "models", items: models }, { id: "material", items: material }, { id: "native", items: sorted(native) }, { id: "code", items: sorted([...packages.values()]) }], texts };
for (const g of out.groups)
  for (const i of g.items) {
    if (!i.holders?.length) delete i.holders;
    i.text = [i.text ?? []].flat();
  }
const json = JSON.stringify(out);
writeFileSync(join(root, "assets/licences.bin"), json);
console.log(`assets/licences.bin ${(json.length / 1024).toFixed(0)} KB, ${texts.length} texts; ${out.groups.map((g) => `${g.id} ${g.items.length}`).join(", ")}`);
const count = new Map();
for (const i of [...native, ...packages.values()]) count.set(i.licence, (count.get(i.licence) ?? 0) + 1);
console.log([...count].sort((a, b) => b[1] - a[1]).map(([l, n]) => `  ${n}  ${l || "(none named)"}`).join("\n"));
if (without.length) console.log(`No licence file in the package, standard text used: ${without.map((i) => `${i.name} (${i.licence})`).join(", ")}`);
if (unknown.length) console.log(`No POM found: ${unknown.join(", ")}`);
