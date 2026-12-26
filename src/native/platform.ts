/** Device services: permissions-gated wrappers over Expo modules. Every call fails soft. */
import Constants from "expo-constants";
import * as LocalAuthentication from "expo-local-authentication";
import * as ImagePicker from "expo-image-picker";
import { Asset, Album, requestPermissionsAsync as requestPhotosPermission } from "expo-media-library";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Linking, Platform } from "react-native";
import { File } from "expo-file-system";
import { fileName } from "../lib/pictures/names.ts";
import { cacheFile } from "./files.ts";

export const platform: "ios" | "android" = Platform.OS === "ios" ? "ios" : "android";
export const appVersion: string = Constants.expoConfig?.version ?? "0.1.0";
export const deviceName: string = Constants.deviceName ?? (platform === "ios" ? "iPhone" : "Android");

export function openSystemSettings(): void {
  void Linking.openSettings().catch(() => undefined);
}

// App lock ----------------------------------------------------------------------------------
/** The phone has no screen lock (any more): there is nothing that could be asked for. */
export async function hasNoScreenLock(): Promise<boolean> {
  try {
    return (await LocalAuthentication.getEnrolledLevelAsync()) === LocalAuthentication.SecurityLevel.NONE;
  } catch {
    return false;
  }
}
export async function authenticate(promptMessage: string, cancelLabel: string): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel });
    return r.success;
  } catch {
    return false;
  }
}

// Photos ------------------------------------------------------------------------------------
/** A copy that is called what the picture shows: people see the name when they send it on. */
async function called(uri: string, title: string, number: string): Promise<File> {
  const to = cacheFile("album", `${fileName(title)}${number}.${(uri.split(".").pop() ?? "jpg").toLowerCase()}`);
  if (to.exists) to.delete();
  await new File(uri).copy(to);
  return to;
}
/** Save image files to Photos (album "Freedomscan" when we may read albums). `title`: their name there, numbered when there are several. */
export async function saveToPhotos(uris: string[], albumName: string, title?: string): Promise<boolean> {
  try {
    const perm = await requestPhotosPermission(true);
    if (!perm.granted) return false;
    let album: Album | null = null;
    try {
      album = await Album.get(albumName);
    } catch {
      album = null;
    }
    for (const [i, uri] of uris.entries()) {
      const copy = title ? await called(uri, title, uris.length > 1 ? ` ${String(i + 1).padStart(String(uris.length).length, "0")}` : "") : null;
      const asset = await Asset.create(copy?.uri ?? uri, album ?? undefined);
      copy?.delete();
      if (!album) {
        try {
          album = await Album.create(albumName, [asset]);
        } catch {
          // add-only permission: the asset is in Photos without an album.
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

export interface PickedImage {
  uri: string;
  width: number;
  height: number;
  fileName?: string | null;
  mimeType?: string | null;
}
export async function pickImages(multiple: boolean): Promise<PickedImage[]> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: multiple,
    quality: 1,
  });
  if (res.canceled) return [];
  return res.assets.map((a) => ({ uri: a.uri, width: a.width, height: a.height, fileName: a.fileName ?? null, mimeType: a.mimeType ?? null }));
}

/** One picture from the phone's own camera app. Null: cancelled, or the camera is not allowed. */
export async function takePhoto(): Promise<PickedImage | null> {
  const p = await ImagePicker.requestCameraPermissionsAsync();
  if (!p.granted) return null;
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 });
  const a = res.canceled ? undefined : res.assets[0];
  return a ? { uri: a.uri, width: a.width, height: a.height, fileName: a.fileName ?? null, mimeType: a.mimeType ?? null } : null;
}

// Sharing & printing ------------------------------------------------------------------------
export async function shareFile(uri: string, mimeType: string, title?: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) return;
  await Sharing.shareAsync(uri, {
    mimeType,
    UTI: mimeType === "application/pdf" ? "com.adobe.pdf" : mimeType === "image/jpeg" ? "public.jpeg" : undefined,
    dialogTitle: title,
  });
}
export async function printPdf(uri: string, landscape = false): Promise<void> {
  await Print.printAsync({ uri, ...(landscape ? { orientation: Print.Orientation.landscape } : {}) });
}
