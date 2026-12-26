/** Cutting a part out of any picture, over the tool that uses it. */
import type { Quad } from "@freedomscan/imaging";
import { Modal } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { fullFrameQuad } from "../../lib/image-ops.ts";
import { useApp } from "../../state/app.tsx";
import { CropScreen } from "../capture/crop-screen.tsx";
import { DarkScreen } from "../dark.tsx";

export interface CropInput {
  uri: string;
  width: number;
  height: number;
}

/** Shown while `photo` is given. `turn`: with buttons to turn the picture and to find a page in it. */
export function CropModal({ photo, hint, onClose, onDone }: { photo: CropInput | null; hint?: string; onClose: () => void; onDone: (quad: Quad) => void }) {
  const { t } = useApp();
  return (
    <Modal visible={photo !== null} animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <DarkScreen>
          {photo ? (
            <CropScreen
              key={photo.uri}
              plain
              photo={photo}
              initial={{ quad: fullFrameQuad(photo.width, photo.height), rotation: 0 }}
              detect={async () => ({ quad: fullFrameQuad(photo.width, photo.height), detected: false })}
              hint={hint ?? t("pi.crop.hint")}
              onClose={onClose}
              onDone={(v) => onDone(v.quad)}
            />
          ) : null}
        </DarkScreen>
      </GestureHandlerRootView>
    </Modal>
  );
}
