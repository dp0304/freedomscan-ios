/**
 * The camera module as the app calls it: `src/native/scan-camera.tsx` and `codes.ts` as they are, with
 * stand-ins for React Native around them and the module in a process of its own. No camera is opened:
 * without the permission the view has to say so, and that is what is looked at here.
 *
 *   node ios/check/calls.ts <program from run.sh> <folder with the pictures of the checks>
 */
import path from "node:path";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { startModule } from "../../../fs-inference/ios/check/expo/host.ts";

const [program, pictures] = process.argv.slice(2);
if (!program || !pictures) throw new Error("usage: node calls.ts <program> <folder>");
const module = startModule(program, "FsCamera");

// What scan-camera.tsx and codes.ts import, as far as they use it on an iPhone.
type Props = Record<string, unknown>;
const world = { props: {} as Props, clipboard: "", used: [] as string[] };
(globalThis as { __world?: typeof world }).__world = world;
const stubs: Record<string, string> = {
  expo: `const all = globalThis.__modules; export const requireOptionalNativeModule = (n) => all.get(n) ?? null;
    export const requireNativeView = () => (props) => { globalThis.__world.props = props; return null; };`,
  "expo-camera": `export const CameraView = () => { globalThis.__world.used.push("CameraView"); return null; }; export const scanFromURLAsync = async () => { globalThis.__world.used.push("scanFromURLAsync"); return []; };`,
  "expo-clipboard": "export const setStringAsync = async (s) => { globalThis.__world.clipboard = s; };",
  "expo-file-system": "export class File { exists = false; create() {} write() {} } export const Paths = { document: '' };",
  "expo-intent-launcher": `export const startActivityAsync = async () => { globalThis.__world.used.push("startActivityAsync"); };`,
  // (React Native's own processColor gives an unsigned 0xAARRGGBB on iOS)
  "react-native": "export const Platform = { OS: 'ios' }; export const Linking = { openURL: async () => true }; export const processColor = (c) => (0xff000000 | parseInt(c.slice(1), 16)) >>> 0;",
};
registerHooks({
  resolve: (name, context, next) => (stubs[name] ? { url: `data:text/javascript,${encodeURIComponent(stubs[name])}`, shortCircuit: true } : next(name, context)),
  load: (url, context, next) =>
    url.endsWith(".tsx") ? { format: "module", shortCircuit: true, source: transformSync(readFileSync(fileURLToPath(url), "utf8"), { loader: "tsx", format: "esm", jsx: "automatic" }).code } : next(url, context),
});
const app = (file: string) => pathToFileURL(path.resolve(import.meta.dirname, "../../../../src/native", file)).href;
const { analyzeFrame, cameraStats, liveScan, ScanCamera } = (await import(app("scan-camera.tsx"))) as typeof import("../../../../src/native/scan-camera.tsx");
const { canReadCodes, joinWifi, readCodes } = (await import(app("codes.ts"))) as typeof import("../../../../src/native/codes.ts");

let wrong = 0;
const check = (ok: boolean, text: string) => {
  if (!ok) wrong++;
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
};
async function fails(code: string, name: string, work: () => Promise<unknown>): Promise<void> {
  try {
    const got = await work();
    check(false, `${name}: no error but ${JSON.stringify(got)}`);
  } catch (e) {
    const error = e as Error & { code?: string };
    check(error.code === code && error.message.length > 5, `${name}: ${error.code} "${error.message.replaceAll("\n", " ").slice(0, 100)}"`);
  }
}
async function until(what: string, ready: () => boolean): Promise<void> {
  const end = Date.now() + 5000;
  while (!ready() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  if (!ready()) check(false, `waited in vain for ${what}`);
}

// The view, with the props that scan-camera.tsx gives it --------------------------------------------------
check(liveScan, "the app has the live camera and not expo-camera's");
type Error_ = { code: string; message: string };
const errors: Error_[] = [];
const codes: unknown[] = [];
/** Renders the component as React would and returns what its native view gets: values and handlers. */
function render(props: Props): { values: Props; handlers: Record<string, (e: { nativeEvent: unknown }) => void> } {
  renderToStaticMarkup(createElement(ScanCamera, props as never));
  const entries = Object.entries(world.props).filter(([k, v]) => k !== "ref" && k !== "style" && !(k.startsWith("on") && v === undefined));
  return { values: Object.fromEntries(entries.filter(([, v]) => typeof v !== "function")), handlers: Object.fromEntries(entries.filter(([, v]) => typeof v === "function")) as never };
}
const every = render({
  style: { flex: 1 }, active: true, facing: "back", flash: "torch", zoom: 0.25, pinchToZoom: true, tapToFocus: true, quality: "max", aspect: "16:9", detect: "card", autoCapture: true, overlayColor: "#2255ff", guide: 210 / 297, animateShutter: false, barcodes: true,
  onMountError: (e: Error_) => errors.push(e), onBarcodes: (c: unknown) => codes.push(c),
});
check(Object.keys(every.values).length === 14 && every.values.overlayColor === 0xff2255ff, `${Object.keys(every.values).length} props: ${Object.keys(every.values).join(", ")}`);
for (const event of ["onCameraReady", "onMountError", "onQuad", "onAutoCapture", "onBarcodes", "onZoom", "onPreviewLayout"]) module.onView(event, (body) => every.handlers[event]?.({ nativeEvent: body }));
const view = await module.view(every.values);
const screen = module.module("Screen");
if (await screen.show!(view, 390, 520)) {
  await until("an error", () => errors.length > 0);
  check(errors.length === 1 && errors[0]!.code === "permission", `without the permission: ${JSON.stringify(errors)}`);
  await module.view(every.values, view);
  check(errors.length === 1, "told once");
  await module.lifecycle("background");
  await module.lifecycle("foreground");
  await module.lifecycle("active");
  check(errors.length === 2, "and again when the user comes back without having granted it");
} else {
  console.log("     This program may use the camera: the view was not shown, so that nothing opens it.");
}
await fails("ERR_CAMERA_NOT_READY", "a photo without a camera", () => module.viewCall(view, "takePicture", { quality: 0.92, shutterSound: false }));
await fails("ERR_CAMERA_NOT_READY", "a photo with the defaults", () => module.viewCall(view, "takePicture", {}));
check((await module.viewCall(view, "focusAt", 0.5, 0.5)) === undefined, "focus without a camera does nothing");
// React takes a prop away by setting it to null.
const nothing = Object.fromEntries(Object.keys(every.values).map((k) => [k, null]));
check((await module.view(nothing, view)) === view, "every prop can be taken away");
check((await module.view({ facing: "up", flash: "later", zoom: Number.NaN, guide: Number.POSITIVE_INFINITY, detect: "cat", barcodes: ["morse"] }, view)) === view, "values it does not know");
check((await module.view(render({}).values)) !== view, "a second camera with the defaults");
await screen.hide!(view);

// Pictures ------------------------------------------------------------------------------------------------
const file = (name: string) => pathToFileURL(path.resolve(pictures, name)).href;
const page = await analyzeFrame(file("page.jpg"), { repeat: 5 });
check(page?.image?.length === 4 && Math.abs(page.image[0].x - 0.2) < 0.01 && page.width === 480 && page.height === 640, `the finder on a page: ${page?.image?.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(" ")} in ${page?.ms.toFixed(1)} ms`);
check((await analyzeFrame(file("table.jpg"), { guide: 0.7, detect: "card" }))?.image === null, "no page on an empty table");
await fails("ERR_UNEXPECTED", "a picture that is not there", () => analyzeFrame(file("nothing.jpg")));
const stats = await (cameraStats() as unknown as Promise<Record<string, number>>);
check(stats.memoryMb! > 5, `numbers for the dev screen: ${JSON.stringify(stats)}`);

check(canReadCodes, "codes can be read");
const found = await readCodes(file("codes.png"));
check(found.map((c) => `${c.type} ${c.text}`).join() === "qr https://www.example.com/menu,ean13 4710088432339", `the largest first: ${JSON.stringify(found.map((c) => [c.type, c.text, c.corners?.map((n) => Number(n.toFixed(2)))]))}`);
check((await readCodes(file("codes.png"), { kinds: ["ean13", "ean8"] })).length === 1, "only the kinds that are wanted");
check((await readCodes(file("codes.png"), { side: 100 })).length === 0, "too small to be read");
check((await readCodes(file("table.jpg"))).length === 0, "no codes");
await fails("ERR_UNEXPECTED", "a picture that is none", () => readCodes(pathToFileURL(program).href));

// A network that nobody can describe to the system, so that it is not asked. (What a real one does only shows
// on a phone: this check must not change the networks of this computer.)
check((await joinWifi({ kind: "wifi", ssid: "a".repeat(33), password: "open sesame", security: "WPA", hidden: false })) === "copied" && world.clipboard === "open sesame", "a network that can't be joined: the password is copied");
check(world.used.length === 0, `nothing of Android or expo-camera was used: ${world.used.join() || "right"}`);

const memory = await module.memory();
console.log(`     memory: ${memory.now.toFixed(0)} MB now, ${memory.peak.toFixed(0)} MB at most`);
await module.lifecycle("destroy");
console.log(wrong ? `${wrong} mistakes` : "all calls as expected");
module.stop();
process.exit(wrong ? 1 : 0);
