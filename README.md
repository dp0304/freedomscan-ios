# Freedomscan / 自由掃描 for iOS

The Freedomscan iOS app, built with Expo SDK 58, React Native 0.88, TypeScript and
expo-router. License: AGPL-3.0-only.

The shared libraries (`@freedomscan/schema`, `core`, `pdf`, `imaging`, `regions`, `i18n`, `sync`,
`ui`) come from [dp0304/freedomscan](https://github.com/dp0304/freedomscan), included here as the git
submodule `freedomscan/`. This repository is the pnpm workspace root, and those packages are
workspace members, so they bundle from source.

The Android app is the same Expo codebase in its own repository,
[freedomscan-android](https://github.com/dp0304/freedomscan-android). The two repositories share
their first commits, so a fix can move across with cherry-pick:

```sh
git remote add android https://github.com/dp0304/freedomscan-android.git
git fetch android
git cherry-pick <commit>
```

## Setup

Requires Node ≥ 24 and pnpm 12.

```sh
git clone --recurse-submodules https://github.com/dp0304/freedomscan-ios.git
pnpm install
```

Cloned without `--recurse-submodules`? Run `git submodule update --init` first.

## Run

```sh
npx expo run:ios                          # needs Xcode
EXPO_PUBLIC_REGION=cn npx expo run:ios    # China edition (consent first, CN storage/AI options)
```

`EXPO_PUBLIC_REGION` is `intl-us` (default) or `cn`. The camera, Face ID and notifications need a
development build on a real device. Expo Go does not have the native modules.

Checks (no device needed):

```sh
pnpm typecheck   # app + tests
pnpm test        # vitest, node environment
pnpm build       # Hermes bundle for iOS (expo export → dist/)
```

## Shared packages

`freedomscan/` is pinned to one commit of dp0304/freedomscan. Change shared code there (not inside
the submodule), push it, then move the pin here:

```sh
git submodule update --remote freedomscan   # latest freedomscan main
pnpm install                                # in case their dependencies changed
pnpm typecheck && pnpm test
git commit -am "Update freedomscan"
```

## Layout

| Path | What |
| --- | --- |
| `app/` | Routes (expo-router). `(tabs)`: Home, Documents, Scan (center button; long-press opens the mode menu), Tools, Me. Also `onboarding`, `camera` (dark UI, §12.6), `review` (§13.5), `crop`, `document/[id]`, `folder`, `smart/[id]`, `search`, `trash`, `tools/*`, `me/*`. |
| `src/lib/` | Plain TypeScript with no React Native imports, unit-tested. Covers: onboarding state machine, home model, capture pipeline, OCR interface, document builder, library (repository interface with memory and SQLite implementations, file layout, folders, versions, trash), reminders, settings, i18n (app catalog plus formatting), tools registry, ID photo pipeline, export. |
| `src/native/` | Expo adapters: files (expo-file-system), SQLite index, image loading and saving, platform (share, print, Photos, notifications, biometrics), the save flow, and tool helpers. |
| `src/state/` | `AppProvider`: settings, i18n, region profile, library, app lock, reminder scheduling. |
| `src/ui/` | Kit components on `@freedomscan/ui/tokens`, icons (SF Symbols / Material), toast. |
| `test/` | Vitest suites. The library contract runs against both the memory repo and SQLite (`node:sqlite`). |
| `freedomscan/` | Submodule: [dp0304/freedomscan](https://github.com/dp0304/freedomscan) (shared packages, server, web, docs). |

The documents are ordinary files: `Documents/<Freedomscan|自由掃描|自由扫描>/<folder>/<name>.pdf`. Metadata is embedded in each PDF (XMP plus `document.json`). The system folder `.freedomscan/` holds thumbnails, versions, pending PDFs and trash. The SQLite index (`freedomscan-library.db`) lives in app-private storage and can be rebuilt. On iOS the library shows in the Files app (`UIFileSharingEnabled`, `LSSupportsOpeningDocumentsInPlace`).

## What is real and what is a stand-in

- Real, on device:
  - capture pipeline (`@freedomscan/imaging`: detect, warp, filter, quality hints)
  - library, versions, trash (30 days) and reminders
  - PDF creation with embedded metadata (`@freedomscan/pdf`)
  - images → PDF, merge, compress to size
  - ID card front/back at actual size, ID photo (crop, background, checks)
  - exam paper cleaning (Original and Blank kept as versions)
  - export everything (ZIP via `@freedomscan/sync`)
  - app lock, en / zh-Hant / zh-Hans
- Cloud sync (§8.9) with WebDAV, 堅果雲, S3-compatible, Freedomscan Cloud and self-hosted:
  - Uses `SyncEngine` from `@freedomscan/sync`, with `readDocumentId` from `@freedomscan/pdf`.
  - `src/lib/sync/store.ts` is a `LocalStore` that keeps each record losslessly as a JSON row in SQLite. Files stay at their library paths. Bytes of new documents are staged in `.freedomscan/tmp/incoming/`, and remote renames move the local file.
  - The repository records every document write in `sync_dirty` (crash-safe).
  - `src/lib/sync/bridge.ts` turns those writes into records before each pass, then applies downloads, external edits, renames, deletes and conflict copies to the library afterwards.
  - Sync runs on app foreground, after each saved capture, and from Settings › Storage › Sync now.
  - Every document shows its state (local / syncing / synced / offline / conflict / failed). The conflict screen defaults to "Keep both".
  - Credentials are kept in the keychain or keystore (expo-secure-store). The device stays the default storage, and sync only runs after you connect a target.
- ID photo specs and the default paper size come from `@freedomscan/regions`. A small built-in list is used only if regions throws.
- OCR: `OcrEngine` is an interface. The defaults are a mock engine and an optional sample engine (Settings › Sample OCR). TODO(native): Apple Vision text recognition.
- Faces: ID photos assume the face is inside the on-screen outline, and the app tells the user so. TODO(native): Vision face detection.
- pdf.js is stubbed on native (`src/native/stubs/pdfjs-dist.js`, wired in `metro.config.js`) because Hermes cannot compile its `import(url)`. Page rasters come from the page images the library already stores. This works for every Freedomscan document. Foreign PDFs report "not available yet". The image codec is pure JS (`jpeg-js`), which is correct but slow on large pages.
- Google Drive, Dropbox, OneDrive, Baidu, Aliyun and iCloud: the choice is remembered but shows "coming soon". The drives need expo-auth-session and client ids; iCloud needs native ubiquity containers.
- Accounts, AI, family, packets, profile cards and sharing links show "coming soon".
- WebDAV, S3 and Cloud sync are covered by tests with `MemoryProvider` (two devices: upload, download, rename, conflict). They have not been run against real servers from a phone.

## Native TODOs

- VisionKit document scanner, live edge detection and auto-capture
- Vision OCR and face detection
- PDFKit rasterizer and a native JPEG codec (or Skia) for the pdf `Rasterizer` / `ImageCodec` interfaces
- Moving pixel work off the JS thread (worklets or native modules)
- Share extension, Files provider, lock-screen control (§8.10)
- Contacts export for business cards
- Drag-to-reorder pages
- Exam touch-up brush
- ID card watermark (needs a text renderer)
- OAuth sign-in for Google Drive, Dropbox, OneDrive, Baidu and Aliyun (expo-auth-session); background sync (BGTaskScheduler)

Note: if CocoaPods asks for `react-native-worklets` when you build, add the version that matches
Expo SDK 58 with `npx expo install react-native-worklets`.
