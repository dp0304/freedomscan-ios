# fs-camera

The scanning camera: a live picture, a page finder in C++ that outlines the paper in it, automatic
shots, full-resolution photos and barcodes. Everything runs on the phone.

The API, with all props and events, is `src/native/scan-camera.tsx`. The camera around the finder is
CameraX on Android and AVFoundation on the iPhone (iOS 16.4 and later). Without the module (Expo Go)
that file falls back to expo-camera: preview and photos, no outline, and `liveScan` is false.

Two more functions of the module are used through `src/native/codes.ts`:

- `readCodes(uri, kinds, side)`: the codes in a picture, corners as fractions of it. `side` is how large
  the picture is looked at: a small one shows whether a code can still be read from far away.
- `joinWifi(ssid, password, security, hidden)`: hands a network from a code to the system, which asks
  whether to save it. Before Android 11, and on an iPhone without the entitlement (below), there is no
  such question: `unavailable`, and the app copies the password (and opens the Wi-Fi settings on Android).

## Trying it

`freedomscan://dev/camera` in a development build has every switch; `?files=file:///…/a.jpg,…&repeat=50`
runs the finder on pictures instead. Events and numbers go to the log as `FSBENCH {json}`.

The emulator's virtual scene is a good test stand:
`adb emu virtualscene-image table /path/page.png` puts a page on the table (an empty path takes it away).
Its back camera has neither zoom nor flash; the emulated front camera has both. The camera starts in front
of a wall: a macro moves it over the table (`adb emu automation play /path/macro`).

## How it works

| Kotlin | Swift | |
|---|---|---|
| `cpp/` | `cpp/` | The finder: plain C++17, C interface in `fs_scan.h`, no dependencies. `cpp/test` runs it on a Mac. |
| `FrameAnalyzer` → `LiveFinder` | the same | One camera frame in, outline, hint and countdown out. |
| `PictureClock`, `OutlineView` | `PictureClock`, `Outline` | Draw the outline at display rate for the very picture the preview shows, so it sticks to the page while the phone moves. |
| `CameraSession` | `CameraSession`, `CaptureHardware` | Set-up with simpler fallbacks, light, zoom, focus, errors and coming back from them. |
| `FsCameraView` | `CameraStage` | Decides when the camera runs, passes results on, takes photos. |
| `CodeWatcher`, `CodeReader` | the same | Barcodes, about eight times a second on a thread of their own. |

Corners travel through sensor coordinates (`Geometry.kt`, `Geometry.swift`), because preview, frames and
photo show different parts of the sensor, turned differently.

Codes are told when the set in view changes or one of them has moved. QR codes and their like correct
themselves and are told at once. Bars do not: with a part of them outside the picture they can still
make a number with a valid check digit. They are told after three passes that read them alike, three
lines each, and of two readings in one place only the more frequent one.

Few QR codes say in which encoding their text is, and neither ZXing-C++ nor Vision ever thinks of
Chinese: `CodeText` (Java and Swift) knows Big5 (Taiwan's e-invoices), GB 18030 and Latin letters by
their bytes and leaves UTF-8 and Japanese to the library.

## Tests

```sh
modules/fs-camera/cpp/test/run.sh                                                 # the finder, 20 s
node_modules/.bin/vitest run --config modules/fs-camera/vitest.config.ts   # names in TypeScript = Kotlin = Swift = C++
sh modules/fs-camera/android/check/run.sh                                        # texts of codes in Java, a second
sh modules/fs-camera/ios/check/run.sh                                            # the iPhone side on a Mac, a minute
```

`ios/check/run.sh` needs neither Xcode nor a phone, only its command line tools: it compiles the module for
Mac Catalyst (first against the real interface of Expo, warnings are errors) and runs it.

- **The core with a camera made of pictures** (`FakeCamera.swift`): frames come 30 times a second as
  `CMSampleBuffer`s through the function that AVFoundation calls. Checked are the countdown and the shot, the
  corners in the view and in the photo for every way to hold the phone, what is drawn, permission,
  interruptions and stumbles, props that change while the camera runs, and which format and photo size is
  chosen from a list like that of an iPhone.
- **Codes** of all thirteen kinds, drawn from the tables of their standards, turned, small, and with texts in
  UTF-8, Big5, GB 18030, Shift-JIS and Latin-1.
- **The module as the app calls it** (`calls.ts`): `scan-camera.tsx` and `codes.ts` as they are, with a
  stand-in for Expo. Without the camera permission the view has to say so; that is as far as it goes here.

No camera is opened and no permission is asked for. `CODES=<folder>` and `SCENES=<folder>` add pictures of
codes and the scenes of `packages/imaging/bench`.

## On the iPhone

- **`ios/`** is the glue for Expo (`FsCameraModule`, `FsCameraView`), `FsCatch` for the exceptions that
  AVFoundation throws past Swift, and `core/`, which knows nothing of Expo.
- **Picture on the screen:** `AVCaptureVideoPreviewLayer`. It does not say which picture it shows, so
  `PictureClock` works it out from when the frames arrive. If the outline swims ahead of the page or behind it
  on a real phone, `PictureClock.margin` is the number to change.
- **Frames:** `AVCaptureVideoDataOutput`, 420 full range, about the size of the screen, late ones dropped.
- **Photo:** 12 megapixels, or the largest size with `quality="max"`; zero shutter lag from iOS 17 where the
  phone has it. Pixels lie as on the sensor and EXIF says which way is up. The corners are those of the moment
  of exposure.
- **Lens:** always the main one, so the picture never jumps from one lens to another. The main lens of recent
  iPhones cannot focus on things nearer than some 20 cm: small cards want zoom, not a hand that comes closer.
  Should that prove a nuisance, `CaptureHardware.find` is where to ask for `builtInDualWideCamera`, which
  changes to the wide lens by itself. Its zoom starts at that lens, so `zoom` and `longest` have to follow.
- **Codes:** Vision, offline. It does not know MaxiCode. Its guess for texts without a named encoding is right
  for UTF-8 and Japanese but never for Chinese, so `CodeText` decodes the bytes of QR codes itself (Big5 first,
  or GB 18030 for readers of simplified Chinese).
- **Wi-Fi from codes** needs the entitlement `com.apple.developer.networking.HotspotConfiguration`, which
  `app.json` of the iPhone app has. A free Apple account cannot sign it: take it out there, and the app copies
  the password instead.
- **iPad:** the picture turns with the app. Two apps side by side keep the camera only where the system allows
  it (`isMultitaskingCameraAccessSupported`); otherwise the view says `in_use`.

What only a real phone can show, and nobody has looked at yet: how exactly the outline sticks to the page,
focus, exposure, flash and torch, the shutter's sound and lag, photo sizes of real cameras, being interrupted
by a call or another app, heat, and joining a network. `freedomscan://dev/camera` has a switch for everything
and shows the numbers.

## Licences

- ZXing-C++ 3.2.2, Apache-2.0, `io.github.zxing-cpp:android` (AAR SHA-256
  `49e564701dd828aecc5e30b3b332369cf90f0de4a1dd84ccf4da32aff5e01c2c`)
- CameraX 1.6.0, Apache-2.0, the version expo-camera brings
- On the iPhone only what iOS brings: AVFoundation, Vision, Core Image, NetworkExtension.
- The finder was written for this app.
