// Metro configuration for the Freedomscan app. This repo is a pnpm workspace whose shared
// packages come from the freedomscan submodule (dp0304/freedomscan).
//
// - expo/metro-config detects the workspace root: it watches the repo, resolves hoisted
//   node_modules, and honours package.json "exports", so workspace packages
//   (`@freedomscan/*`, which export TypeScript sources with `.ts` import specifiers) bundle as-is.
// - pdf.js cannot be compiled by Hermes (it contains `await import(url)`), and the app does not
//   need it: every `pdfjs-dist/*` request resolves to a small stub that fails at call time.
// - zod carries its error messages in sixty languages; nobody sees them here.
// - The screens under `app/dev` (sample documents, benches) stay out of release builds, unless one is made with
//   `EXPO_PUBLIC_DEV_TOOLS=1`.
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

const PDFJS = /^pdfjs-dist(\/.*)?$/;
const PDFJS_STUB = path.resolve(__dirname, "src/native/stubs/pdfjs-dist.js");
const upstreamResolveRequest = config.resolver.resolveRequest;

// The engine page and its data files are shipped as assets.
config.resolver.assetExts.push("html", "bin", "onnx", "wasm");

if (process.env.NODE_ENV === "production" && process.env.EXPO_PUBLIC_DEV_TOOLS !== "1") {
  const listed = config.resolver.blockList;
  config.resolver.blockList = [...(Array.isArray(listed) ? listed : listed ? [listed] : []), /[\\/]app[\\/]dev[\\/].*/];
}

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (PDFJS.test(moduleName) && platform !== "web") {
    return { type: "sourceFile", filePath: PDFJS_STUB };
  }
  if (/locales\/index\.js$/.test(moduleName) && /[\\/]zod[\\/]/.test(context.originModulePath)) return { type: "empty" };
  const resolve = upstreamResolveRequest ?? context.resolveRequest;
  return resolve(context, moduleName, platform);
};

module.exports = config;
