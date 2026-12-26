# fs-inference

Neural networks on the phone: ONNX Runtime behind a small module, in Kotlin for Android and in Swift
for iPhones. It reads text (PP-OCRv6, part of the app) and runs any other ONNX network on pictures or
tensors, offline.

The API, with all options, is `src/native/inference.ts`. Both sides have the same functions, options,
results and error codes (`test/contract.test.ts` compares them). In an app without the module
`isAvailable` is false and every call fails with the code `unavailable`.

## Text recognition from the engine page

`packages/ocr` runs in the engine's WebView and needs a runtime with two functions. Only big tensors
are handled here; finding boxes, characters and layout stay in TypeScript.

In the app, once at start:

```ts
engine.handle("inference.detect", (p) => detectText({ ...(p as DetectTextOptions), file: true }));
engine.handle("inference.recognize", (p) => recognizeText(p as RecognizeTextOptions));
```

In the engine:

```ts
import { createOcrEngine, type LineTokens, type OcrRuntime, type PageSource } from "@freedomscan/ocr";

const size = ({ width, height, pixels }: PageSource) => ({ width: width ?? pixels.width, height: height ?? pixels.height });

const runtime: OcrRuntime = {
  async detectText({ page, maxSide }) {
    const map = (await hostIo().ask("inference.detect", { image: page.ref, side: maxSide })) as { uri: string; width: number; height: number };
    const { width, height } = size(page);
    return { data: await readBytes(map.uri), width: map.width, height: map.height, scaleX: width / map.width, scaleY: height / map.height };
  },
  async recognizeText({ page, quads }) {
    return ((await hostIo().ask("inference.recognize", { image: page.ref, quads, size: size(page) })) as { lines: LineTokens[] }).lines;
  },
};
const ocr = createOcrEngine({ runtime });
await ocr.read({ ref: uri, width, height, pixels }); // `pixels` may be smaller than the file
```

- `ref` is the `file://` URI of the picture. Lines are read from that file at full resolution.
- Parts of a page (`region`) come without a `ref`: write them to a file with `writeOut` first.
- `ask` passes on neither the abort signal nor error codes. To stop a job, keep an `AbortController`
  per request in the app and abort it from a third handler.

From React Native itself `createOcrEngine({ runtime: nativeOcrRuntime() })` does the same, but layout
analysis then runs in Hermes, which is slow.

## The models

`packages/ocr/models` has `ppocrv6-det.onnx`, `ppocrv6-rec.onnx` and their licence; it is not in git.
`pnpm --filter @freedomscan/ocr models` downloads it. Gradle and `pod install` copy the files into the
app and look in `freedomscan/`, `../haoscan/` and `../freedomscan/`, or where `FREEDOMSCAN_OCR_MODELS`
points; without them the build stops and says so. They are stored uncompressed and used where they lie
in the app. (On iOS they go through `ios/models`, which git ignores: a pod can only take files from its
own folder.)

Other networks: download to a file and `loadModel(id, uri)`. One that has to be in the app from the start
goes into the same folder, into the list `files` in `android/build.gradle` and into `model_files` in
`FsInference.podspec`; its source is then `asset:///models/x.onnx`.

## ONNX Runtime

Version 1.28.0 on both sides: from 1.29 on it contains a client that sends usage statistics to Microsoft.
Should a newer version be needed, that client has to go.

- **Android** takes it from Maven. The client is also taken out here: the manifest entry that starts it, its
  keep rules (R8 then drops the code) and an environment variable. Check the merged manifest for
  `TelemetryInitializer` after an update.
- **iOS:** run `sh modules/fs-inference/ios/onnxruntime.sh` once before `pod install`. It downloads Microsoft's
  NuGet package (139 MB, checked by its SHA-256) and puts the framework into `ios/onnxruntime`, where the
  podspec finds it. Without it the podspec asks for the official pod `onnxruntime-c`, which is the same
  build, but the certificate of its server did not fit its name in December 2026. The library calls no
  networking function and contains no address to send anything to.

## How it works

- One thread takes calls in order. A page is read by several threads, one line each. Batches were
  slower, and their padding changed the result for 103 of 502 lines.
- Networks are released after 2 minutes without use, pictures after 15 seconds, both at once when the
  system asks for memory or the app is left. They come back by themselves.
- Pictures are scaled with exactly the numbers of `packages/imaging`. `test/golden.test.ts` fails when
  that code changes; its comment says what to do then.
- The Swift side is laid out like the Kotlin side: `ios/core/Lines.swift` is `Lines.kt` and so on. It
  talks to ONNX Runtime through a little C (`ios/ort`). `FsInferenceModule.swift` and `Records.swift` are
  all that knows Expo.
- Pictures from an iPhone's camera (HEIC) and JPEGs are decoded by the system. It rounds colours a little
  differently from other decoders: 15 of 501 lines on photos came out with another space, bracket or
  digit than on the computer, from the same pixels none.

## Measurements

**Android**, emulator with 4 equal cores (Apple M4), A4 page at 1697 × 2400 with 64 lines, computer idle:

| | ms |
| --- | --- |
| find text (896 × 1280), 1 / 2 / 3 / 4 / 6 threads | 349 / 188 / 138 / 115 / 242 |
| read 64 lines, 1 / 2 / 3 / 4 / 6 side by side | 4223 / 2241 / 1502 / 1208 / 1212 |
| the same in batches of 8, 4 threads | 1644 |
| load both networks | 43–71 |

Memory: reading a page needs about 230 MB more than the app alone at its peak; 66 MB of it were left
after a memory warning (development build).

NNAPI needs fixed sizes and took 1122 ms to find text, WebGPU 129 ms after a first run of 916 ms.
XNNPACK was no faster and crashed in the recogniser, so it is not offered. Half precision and bf16
were slower or did not run.

**iOS**, the Swift module on a Mac with an M4 (4 fast cores) while other work was running, A4 page at
2480 × 3508 with 65 lines:

| | ms |
| --- | --- |
| find text (896 × 1280), 1 / 2 / 3 / 4 / 6 threads | 452 / 257 / 189 / 169 / 164 |
| read 65 lines, 1 / 2 / 3 / 4 / 6 side by side | 4836 / 2302 / 1754 / 1467 / 1196 |
| load both networks | 41 |
| decode the picture | 40 |

Memory: at most 201 MB while finding and 257 MB in all, 10 MB after a memory warning. Compiled without
optimisation the same page takes three times as long, so the podspec optimises development builds too.

Core ML (`provider: "coreml"`) is not worth it: finding took 212 ms after a first run of 5 s and 893 MB,
reading 18 s and 1.4 GB, because every line has another size.

No real phone has been measured yet, neither Android nor iPhone.

## Tests

```sh
pnpm exec vitest run --config modules/fs-inference/vitest.config.ts   # client, golden numbers, names on all sides
sh modules/fs-inference/ios/check/run.sh                              # the iPhone side, on a Mac
cd android
./gradlew :fs-inference:testDebugUnitTest                             # arithmetic, threads, memory
./gradlew :fs-inference:connectedDebugAndroidTest                     # on a device: pictures, networks, errors
```

`ios/check/run.sh` needs only the command line tools of Xcode: it compiles the Swift code for Mac Catalyst.
First against the interface of the real ExpoModulesCore (types and threads only: that library cannot be
linked without Xcode), then with a small stand-in for it (`ios/check/expo`, which the other modules use
too). With that the module runs in a process of its own and `src/native/inference.ts` calls it from Node:

1. arithmetic, golden numbers, threads, memory, pictures in all eight EXIF orientations and as HEIC, errors
2. 17 pages through `detectText` and `recognizeText`, compared line by line with `packages/ocr` on Node
3. every kind of call, mistakes, aborting, a memory warning
4. the app's other networks (faces, cutting out, clearing up, handwriting, formulas) against onnxruntime-node

Pages and photos come from the benches of the main repository beside this one; `PAGES="a.png b.jpg"` reads
others. `ios/check/speed.ts` measures times by threads.

`freedomscan://dev/inference?files=<uri>` (development builds) reads pictures and logs the times;
`scripts/compare.ts` compares the result with `packages/ocr` on this computer.
