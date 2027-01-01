/**
 * Ways into the app from outside: the menu on its icon (hold it), and on Android the tile in the quick settings and
 * the widget on the home screen. All open addresses of the app; `app/+native-intent.ts` and `_layout.tsx` take them in.
 * And what is seen of it there: the picture among the recent apps, the library in the file picker. The native part is
 * `modules/fs-entry`; without it (older development build) there is none of this.
 */
import { requireOptionalNativeModule, type EventSubscription } from "expo";
import { router } from "expo-router";
import type { ToolId } from "../lib/tools.ts";

interface Native {
  setShortcuts: (items: { id: string; label: string; url: string; symbol: string }[]) => Promise<void>;
  hideInRecents?: (on: boolean) => void;
  // Android
  systemButtons?: (dark: boolean, veil: boolean) => void;
  nameTile?: (label: string) => void;
  hasTile?: () => boolean;
  canOfferTile?: boolean;
  offerTile?: (label: string) => Promise<boolean>;
  nameWidget?: (words: Record<string, string>) => void;
  hasWidget?: () => boolean;
  canOfferWidget?: () => boolean;
  offerWidget?: () => Promise<boolean>;
  shareLibrary?: (folder: string | null, closed: readonly string[]) => Promise<void>;
  // iOS
  keepOutOfBackup?: () => Promise<number>;
  takeEntry?: () => Promise<string | null>;
  addListener: (event: "onEntry", fn: () => void) => EventSubscription;
}
const native = requireOptionalNativeModule<Native>("FsEntry");

type T = (key: string) => string;

/** Launchers show four. The pictures of Android are in the module, called like the tools. */
const MENU: readonly { id: ToolId; path: string; symbol: string }[] = [
  { id: "scan", path: "/camera?mode=document", symbol: "doc.viewfinder" },
  { id: "id_card", path: "/camera?mode=id_card", symbol: "person.text.rectangle" },
  { id: "text", path: "/camera?mode=document&then=text", symbol: "text.viewfinder" },
  { id: "qr_scan", path: "/tools/qr", symbol: "qrcode.viewfinder" },
];

/** Names in the app's language; again whenever that changes. */
export function nameEntries(t: T): void {
  if (!native) return;
  const items = MENU.map((m) => ({ id: m.id, label: t(`tool2.${m.id}`), url: `freedomscan://${m.path.slice(1)}`, symbol: m.symbol }));
  void native.setShortcuts(items).catch(() => undefined);
  native.nameTile?.(t("tool2.scan"));
  native.nameWidget?.(Object.fromEntries(items.map((m) => [m.id, m.label])));
}

/** The system can ask whether the tile may go into the quick settings (Android 13 and later). */
export const canOfferTile = native?.canOfferTile === true;
export const hasTile = (): boolean => native?.hasTile?.() === true;
/** Asks. True when the tile is there afterwards. */
export const offerTile = async (t: T): Promise<boolean> => (await native?.offerTile?.(t("tool2.scan"))) === true;

/** The launcher can put the widget on the home screen after a question of its own; others are dragged there from the launcher's list. */
export const canOfferWidget = (): boolean => native?.canOfferWidget?.() === true;
export const hasWidget = (): boolean => native?.hasWidget?.() === true;
export const offerWidget = async (): Promise<void> => void (await native?.offerWidget?.());

/** iPhone: nothing of the library goes into iCloud or a backup on a computer, as the privacy page says. (Android: `allowBackup` in app.json.) */
export const keepOutOfBackup = (): void => void native?.keepOutOfBackup?.().catch(() => undefined);

/** Among the recent apps the system shows a picture of what was open last. With the app lock on it shows none. */
export const hideInRecents = (on: boolean): void => native?.hideInRecents?.(on);

/** Android: the buttons of the system at the bottom of the screen, dark or light, with its veil behind them or without (`src/ui/system-buttons.tsx`). */
export const systemButtons = (dark: boolean, veil: boolean): void => native?.systemButtons?.(dark, veil);

/** Android. On the iPhone the library is a folder in the app "Files". */
export const canShareLibrary = native?.shareLibrary !== undefined;
/**
 * The library in the file picker of the system, for apps that ask for a file. `root` null: nothing is seen from outside.
 * `closed`: folders that have a lock of their own.
 */
export const shareLibrary = async (root: string | null, closed: readonly string[] = []): Promise<void> => native?.shareLibrary?.(root === null ? null : decodeURIComponent(root.replace(/^file:\/\//, "")), closed);

/** The screen in front, and whether the first steps are done; `_layout.tsx` keeps both. */
export const now = { front: "", welcomed: false };

/** The four tabs. Every other address is a screen on top of them. */
const TABS: ReadonlyMap<string, string> = new Map(["", "/documents", "/tools", "/me"].map((path) => [path || "/", `/(tabs)${path}`]));

/**
 * Goes where an address points, while the app is open. A camera that is in front already is replaced: two can't run at
 * once. The tabs are there already, too: pushed, a second set of them would lie on the first, and take memory until the
 * app ends.
 */
export function enter(url: string): void {
  if (!now.welcomed) return;
  const path = `/${url.replace(/^[a-z][a-z\d.+-]*:\/+|^\/+/i, "")}`;
  const bare = path.split("?")[0]!;
  const tab = TABS.get(bare);
  if (tab) router.dismissTo(tab as never);
  else if (bare === now.front) router.replace(path as never);
  else router.push(path as never);
}

/** iOS: the menu does not open an address, it tells the app what was tapped. */
export function onMenu(): () => void {
  if (!native?.takeEntry) return () => undefined;
  const look = () => void native.takeEntry?.().then((url) => url && enter(url), () => undefined);
  look();
  const sub = native.addListener("onEntry", look);
  return () => sub.remove();
}
