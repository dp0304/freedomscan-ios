# fs-share

Files on their way out of the app: several at once into the share sheet, ZIP archives, folders of the
phone, and a page for a computer in the same network. Kotlin on Android, Swift on the iPhone (iOS 16.4 and
later).

The API is `src/native/fs-share.ts`. On it stand `deliver.ts` (save, open, share) and `mirror.ts` (a second
copy of every PDF in a folder of the phone). Both sides have the same functions, events, records and error
codes; `test/contract.test.ts` compares them. In an app without the module sharing and archives take a
slower way through TypeScript; folders and the page are not offered (`canCopyToTree`, `canServe`).

## What is where

| Kotlin | Swift | |
| --- | --- | --- |
| `FsShareModule` | the same | What the app calls, and the share sheet. |
| `Zip` | the same | Archives written file by file, without compressing: a library of many gigabytes needs no memory, and the length is known before the first byte. |
| `Names` | the same | File names from outside, numbers for names that are taken. |
| `Tree` | `Tree`, `Folders`, `FolderPicker` | Folders the user has chosen. |
| `Lan`, `server/` | the same | The page for the computer: a small web server, open while its screen is. `Gate` asks for the six digits, `Desk` answers. |
| `web/fs-share-page.html` | the same file | What the computer shows. Nothing in it comes from the internet. |

## Folders

A folder has an address that stays the same, and files in it have plain paths like `發票/2026/a.pdf`. On both
systems:

- A copy is written under another name first and then renamed: nobody ever sees half a file.
- A file that is there already is only replaced when the caller says so; otherwise ours gets a number.
- `gone` (deleted, or its stick is out), `denied` and `space` stop a batch; after `failed` the next file may
  still work.
- What is in a folder is remembered for five seconds, so that a batch doesn't list it again for every file.

On the iPhone:

- **The permission** is a bookmark. `Folders` keeps them in `Application Support/fs-share/folders.plist` and
  gives the app `folder://<id>` instead, because a bookmark changes: it is made anew when the folder has
  moved or got another name. `expo-file-system` has a folder picker too, but its permission ends with the
  app.
- **Other apps** own these folders (iCloud Drive, a server, a stick), so every access goes through
  `NSFileCoordinator`: the owner hears of changes, and we wait while it uses a file, at most a minute.
- **On the phone itself** a copy shares its blocks with the original and takes no room.
- **iCloud** can leave a small `.a.pdf.icloud` in place of a document that is only in the cloud. It counts as
  `a.pdf` with an unknown size; it can be replaced and removed but not moved, so the app copies it again.
- **A folder in "Recently Deleted"** is still found by the system. It counts as gone.
- **The app's own folder** can't be chosen: the library lies there and shows in the Files app, and removing a
  second copy would remove the document. `FolderPicker` says so and asks again. Its two sentences are in
  `FolderPicker.swift`, in the language of the system's window.

`openWith` shows a file in the iPhone's own viewer, from where it goes on to other apps; an iPhone can't be
asked for "the app for this file".

## Tests

```sh
pnpm exec vitest run --config modules/fs-share/vitest.config.ts   # names in TypeScript = Kotlin = Swift
sh modules/fs-share/ios/check/run.sh                              # the iPhone side, on a Mac
cd android && ./gradlew :fs-share:testDebugUnitTest               # archives and the server
```

`ios/check/run.sh` needs only the command line tools of Xcode and compiles for Mac Catalyst:

1. The module against the interface of the real ExpoModulesCore, with complete checks of threads; warnings
   are errors.
2. The server, archives and names: the cases of `ServerTest.kt` and `ZipTest.kt`.
3. The folders on four kinds of disks, three of them in small images: the Mac's own, ExFAT, HFS+ and an APFS
   that tells capitals from small letters. Names in every script, replaced, moved and removed files, a full
   disk, other programs in the same folder, a folder that is moved, deleted, brought back or closed to us, a
   stick that is pulled out and comes back.
4. `fs-share.ts`, `deliver.ts` and `mirror.ts` as the app has them, calling the module in a process of its
   own (with the stand-in for Expo from `fs-inference/ios/check/expo`). The system's windows open on a screen
   that plays the user.

What only an iPhone can show, and nobody has looked at yet: the permission after a restart (on a Mac a
bookmark works without one), iCloud Drive with documents that are not on the phone, folders of other apps
and servers, real sticks, and the system's windows themselves.
