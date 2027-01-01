/** Glyphs and colours of the places files can go to. */
import type { StorageKind } from "@freedomscan/schema";
import type { HueName } from "@freedomscan/ui/tokens";
import type { IconName } from "./icons.tsx";

export const PLACE: Partial<Record<StorageKind, { icon: IconName; hue: HueName }>> = {
  device: { icon: "device", hue: "cobalt" },
  google_drive: { icon: "cloud", hue: "sky" },
  webdav: { icon: "storage", hue: "cobalt" },
  jianguoyun: { icon: "cloud", hue: "amber" },
  s3: { icon: "layers", hue: "coral" },
  self_hosted: { icon: "device", hue: "teal" },
};

export const placeIcon = (kind: StorageKind): IconName => PLACE[kind]?.icon ?? "cloud";
