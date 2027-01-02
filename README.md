# Freedomscan / 自由掃描 for iOS

A document scanner in which every feature is free and nearly everything runs on the phone: it finds and
flattens the page, cleans it, reads its text, turns it into PDF, Word, Excel or PowerPoint, and keeps plain
files where you choose. It works without signing in to anything; signing in with Google is optional and backs up to
your own Google Drive. No ads, no analytics. License: AGPL-3.0-only.

Built with Expo SDK 58, React Native 0.88, TypeScript and expo-router. The shared libraries come from
[dp0304/freedomscan](https://github.com/dp0304/freedomscan), included here as the git submodule
`freedomscan/`; this repository is the pnpm workspace root and those packages are workspace members.

The Android app is the same codebase in its own repository,
[freedomscan-android](https://github.com/dp0304/freedomscan-android), and is where the work happens first. The
two share their first commits, so a fix can move across with cherry-pick:

```sh
git remote add android https://github.com/dp0304/freedomscan-android.git
git fetch android
git cherry-pick <commit>
```

> **This app has never run on an iPhone.** The machine it was written on has no Xcode. Types, tests, the script
> bundle and the engine (in WebKit) are checked, and the Swift code of the native modules is compiled and tested on a
> Mac. What needs a build of the whole app or a phone is not: see [What is not there yet](#what-is-not-there-yet).

## Setup

Node ≥ 24, pnpm 12 and Xcode 26.4 or later with CocoaPods. The app runs on iOS 16.4 and later.

```sh
git clone --recurse-submodules https://github.com/dp0304/freedomscan-ios.git
cd freedomscan-ios
pnpm install
pnpm models                                   # the networks that read text (31 MB, not in git)
sh modules/fs-inference/ios/onnxruntime.sh    # ONNX Runtime, which runs them (139 MB, not in git)
pnpm engine                                   # builds assets/engine from engine/src
```

Cloned without `--recurse-submodules`? Run `git submodule update --init` first.

An Apple account without a paid membership can't sign for joining Wi-Fi networks. Take
`com.apple.developer.networking.HotspotConfiguration` out of `app.json` then: after a Wi-Fi code was scanned, the app
copies the password instead.

## Run

```sh
pnpm ios                            # expo run:ios
EXPO_PUBLIC_REGION=cn pnpm ios      # China edition (consent first, its own storage and AI choices)
```

`EXPO_PUBLIC_REGION` is `intl-us` (default) or `cn`. Expo Go lacks the native modules.

**`pnpm engine` has to run again** after every change in `engine/` or in a package the engine uses, before
the app is reloaded or bundled.

Checks, none of which needs a phone:

```sh
pnpm typecheck   # app, engine and tests
pnpm test        # vitest in Node, SQLite included
pnpm build       # engine and Hermes bundle (dist/)
```

The Swift code of a module needs a Mac, but only the command line tools of Xcode. It is compiled for Mac Catalyst and
run; the README of each module says what is looked at:

```sh
sh modules/fs-camera/ios/check/run.sh
sh modules/fs-inference/ios/check/run.sh
sh modules/fs-share/ios/check/run.sh
```

`freedomscan://dev/seed`, `dev/bench`, `dev/camera`, `dev/stage`, `dev/inference` and `dev/docs` are screens for
trying parts of the app on their own. They exist in development builds, and in release builds made with
`EXPO_PUBLIC_DEV_TOOLS=1`.

### Without Xcode

**Actions > iOS > Run workflow** (`.github/workflows/ios.yml`) builds the app for a simulator on GitHub's computers and
starts it there. The app, a picture of its first screen and the log of the build can be downloaded from the run. It
builds what has been pushed, with the commit of `freedomscan` that is pinned here: push that repository first and move the
pin. (In a private copy of the two, the secret `CHECKOUT_TOKEN` has to hold a token that can read both.) Nobody has run
it yet.

### Google sign-in

Signing in with Google is the only account the app itself offers, it is optional, and it does one thing: back up to the
user's own Google Drive. It needs a **client ID**, and there is none in this repository. Whoever builds the app makes one
in a Google Cloud project of their own (free, no billing account). Without it the app works as always and says on the
Google page that this build isn't set up.

In the [Google Cloud console](https://console.cloud.google.com/):

1. Create a project. Use **one project for Android and iOS**: with the permission the app asks for, Google shows it only files
   that were made by an app of the same project.
2. *APIs & Services > Library*: enable the **Google Drive API**.
3. *Google Auth Platform > Branding*: name of the app, support address, home page, link to a privacy policy.
4. *Audience*: **External**. While it is in *Testing*, only the (up to 100) test users listed there can sign in, and every
   sign-in **ends after 7 days**. *Publish app* ends both.
5. *Data access*: add `https://www.googleapis.com/auth/drive.file` and nothing else. Google counts it as non-sensitive: no
   security assessment, only the check of name and logo.
6. *Clients > Create client > iOS*: the bundle ID, `app.freedomscan` (a fork enters its own).
7. Copy `.env.example` to `.env.local`, enter the ID as `EXPO_PUBLIC_GOOGLE_CLIENT_ID_IOS` and build again.

Google sends the sign-in window back to the client ID written backwards, `com.googleusercontent.apps.<ID>:/oauth2redirect`.
The app works that address out of the ID; there is nothing to enter in the console or in `app.json`.

No client secret is made or needed: the app uses the system's browser with PKCE (`src/lib/google/`, `src/native/google.ts`).
The refresh token lies in the keychain and nowhere else. The library's folder is held by its id, and checked with every pass:
after access was withdrawn and given again, Google doesn't show the app its older files any more, and a second folder of
the same name must not be taken for the first (`src/lib/google/drive.ts`).

"Stop syncing" deletes the token and signs out this device only; Google isn't told, and other devices go on. What stays is
the folder's id and what had been the same on both sides (`src/lib/google/left.ts`), so the same account goes on in the same
folder later, without second copies. Whatever is missing on one side by then is not taken for deleted: it comes back from the
other (`src/lib/sync/come-back.ts`). "Withdraw Google access" is a choice of its own. It ends the access of every device, and
counts as done only when Google has confirmed it.

**Nobody has tried this against the real Google yet.** The tests use a pretended one (`test/helpers/google.ts`).

## How it is built

React Native draws the screens, keeps the library and gives orders. Heavy work is done elsewhere:

| | |
| --- | --- |
| **Engine** (`engine/`) | A hidden WebView with worker threads. Pixels, PDF, Office files, templates, layout of read text, formulas and translation run there, because Hermes interprets such loops 6 to 13 times slower and would hold up the screen. The app calls `engine.call("task", params, { lane, signal, onProgress })`; files go in and out as files. Tasks are listed in `engine/src/registry.ts`, parts are loaded when they are first needed. |
| **`modules/fs-camera`** | AVFoundation and a page finder in C++: live outline, hints, automatic shots, bar codes. |
| **`modules/fs-inference`** | ONNX Runtime for the networks that read text, find faces and tell handwriting from print. |
| **`modules/fs-share`** | ZIP files, folders of the phone, and the small web server behind 「傳到電腦」. |
| **`modules/fs-entry`** | The menu of the app's icon, the sheet over the app in the app switcher while the app lock is on, and the mark that keeps the library out of iCloud and backups. |

The page editor is a canvas in a WebView of its own (`packages/studio`, `src/native/stage.tsx`), so that what one
sees and what is written into the PDF are drawn by the same code.

| Path | What |
| --- | --- |
| `app/` | Routes. `index`: home. `search`: "What do you want to do?", files and functions in one field. `documents`, `tools` (all functions), `me`. `camera`, `review`, `crop`: a scan from photo to document. `document/[id]`: the viewer. `doc/[id]/*`: one tool, one document. `tools/*`: tools with a start of their own. |
| `src/lib/` | Plain TypeScript without React Native, unit-tested: library, page states and versions, capture pipeline, list of all tools, settings, sync bridge, texts in English, 繁體中文 and 简体中文. |
| `src/native/` | The phone: engine client, documents (`docs.ts` is the API every screen uses), models, text recognition, sync, sharing. |
| `src/state/`, `src/ui/` | Hooks and components. Pictures and icons come from `@freedomscan/ui/art`. |
| `assets/models/` | Small networks that are part of the app. Larger ones are downloaded when a tool first needs them, after asking (`src/native/models.ts`). |
| `plugins/` | `with-share-name.js` gives the app's name to its entry in the share sheet, in all three languages. |
| `assets/licences.bin` | What Me › Privacy › Open-source licences shows. `node scripts/licences.mjs` writes it after a build; run it when dependencies change. |

### Documents

Ordinary files: `Documents/<Freedomscan|自由掃描|自由扫描>/<folder>/<name>.pdf`, with details inside the PDF (XMP and
`document.json`). `.freedomscan/` next to them holds page pictures, page states, versions and trash. Edits never
touch the original photo; the first version and the last 20 can be brought back. The index (`freedomscan-library.db`) can be
rebuilt from the files. The library shows in the Files app (`UIFileSharingEnabled`,
`LSSupportsOpeningDocumentsInPlace`).

### Sync

Google Drive, by signing in with Google; and storage or a server people have themselves: WebDAV (NAS, Nextcloud, 堅果雲),
S3-compatible storage and self-hosted servers. The device stays the default;
nothing is sent before a place was connected. `src/lib/sync/bridge.ts` queues every change of a document, hands
it to `SyncEngine` of `@freedomscan/sync` and brings in what changed elsewhere, file by file while a pass runs.
When both sides changed, both are kept. Credentials live in the keychain.

### AI

Tools that need a large model use the user's own key (Claude, OpenAI, Gemini, DeepSeek, 通義, 智譜, Kimi or any
OpenAI-compatible address) straight from the phone, or hand the page to an AI app that is installed. Without
either, the offline part of a tool still works. Sensitive documents are never sent without a question.

## What is not there yet

- **A build of the whole app.** `expo prebuild` and `pod install` run through, and the three larger modules compile
  against the pods; nobody has compiled the app itself or started it.
- **A real iPhone.** Nobody knows yet how exactly the outline sticks to the paper, how focus, flash and photo sizes
  behave, how fast and how warm text recognition runs, whether the permission for a chosen folder outlives a restart,
  and how iCloud Drive, sticks and the share sheet answer. The READMEs of the modules list what to look at.
- iCloud Drive as a storage place for sync (a folder there can be chosen for a second copy of every PDF), widgets, the
  Lock Screen control, sync while the app is closed.
- Google Drive needs a client ID (see [Google sign-in](#google-sign-in)) and has never been tried against the real Google.
- OneDrive, Dropbox, Baidu and Aliyun need a sign-in of their own; they are hidden until then.
- Sync has run against a small WebDAV server and simulated ones, not against every product.
- The AI tools have run against a pretend service only.

## Shared packages

`freedomscan/` is pinned to one commit. Change shared code in its own repository, push it, then move the pin:

```sh
git submodule update --remote freedomscan
pnpm install && pnpm engine
pnpm typecheck && pnpm test
git commit -am "Update freedomscan"
```
