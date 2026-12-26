# fs-entry

Ways into the app from outside: the menu on its icon (hold it) on both systems, and on Android a tile in
the quick settings, a widget for the home screen, and the documents in the file picker of other apps. The API
is `src/native/entry.ts`; without the module there are simply no such ways.

Everything opens an ordinary address of the app (`freedomscan://camera?mode=id_card`), so there is nothing
to keep in step but the four entries in `entry.ts`.

| | Android | iPhone |
| --- | --- | --- |
| Menu on the icon | Shortcuts, made at start in the app's language. An address opens the app through `app/+native-intent.ts`. | Quick actions. The system tells the app what was tapped, also when that started it: `Entry` keeps the address until JavaScript asks (`takeEntry`). |
| Tile | `ScanTile`. Runs without JavaScript, because the app may not be in memory; the phone is unlocked first. From Android 13 the app can offer it (`offerTile`), before that it is dragged into place by hand. | – |
| Widget | `ScanWidget`: scan, ID card, text, codes. Drawn by the launcher from the resources here, so it costs nothing while the app is closed. Narrower than 230 dp only the first one is left. The app can offer it (`offerWidget`). | – |
| Documents in other apps' file picker | `LibraryProvider`, see below. | The system's own: the library folder shows under "On my iPhone" (`UIFileSharingEnabled`). |

- **The app's language** need not be that of the phone, so labels come from JavaScript. The tile and the widget
  keep the last ones, since they can show before the app has ever run again.
- **Addresses always open this app**: the intent names it, because another app could claim the same scheme.
- **The first steps come first**: until they are done, `enter()` does nothing.
- **A button for the lock screen or the control centre** of the iPhone needs an extension of its own
  (WidgetKit). There is none yet.

## Documents in the file picker (Android)

Whoever attaches a file in a mail or on a web page finds the library beside "Downloads": folders, search by name, small
pictures of the first page. `LibraryProvider` reads the library folder itself and needs no JavaScript.

- Only the system may ask it (`MANAGE_DOCUMENTS`). The other app gets the one file that was tapped, and only to read.
- `shareLibrary(folder, closed)` says what is seen. The app shares nothing while the app lock is on, leaves out the
  folder for ID papers when that one is locked, and the switch under Privacy turns all of it off (`src/state/app.tsx`).
- Names that begin with a dot (the app's own data) and everything but PDFs stay unseen; a path that leads out of the
  library, by `..` or by a link, finds nothing. Only the names given out here are taken (`Shelf`): whether a document
  lies in the one folder an app was given is told from the text of its address alone.

## Seen from outside

`hideInRecents(true)`, set while the app lock is on: the picture among the recent apps would show the document that was
open last. From Android 13 that picture alone is left out; before that the window can't be photographed at all. On the
iPhone a plain sheet (`Cover`) lies over the app from the moment it is in the background, which is when the system takes
its picture, until the lock screen is up again.

## Check

```sh
cd android && ./gradlew :fs-entry:testDebugUnitTest   # what the file picker may see and open
sh modules/fs-entry/ios/check/run.sh                  # the iPhone side, on a Mac
```

The second one compiles the Swift file for Mac Catalyst against the interface of the real ExpoModulesCore; warnings are
errors. The menu of an icon exists only on a phone, so nothing runs there. The Android side was tried on an
emulator: the menu, the tile with the app closed, the app's own question whether tile and widget may be added, all four
buttons of the widget in light and dark, and the library in the system's file picker (folders, search, small pictures).
