/** Where more pictures come from: the album, saved documents, the camera. */
import { useState } from "react";
import { engine } from "../../native/engine/index.ts";
import { pickImages, takePhoto, type PickedImage } from "../../native/platform.ts";
import { useApp } from "../../state/app.tsx";
import { toastError } from "../errors.ts";
import { MenuList, Sheet } from "../kit.tsx";
import { PagesModal, type PickedPage } from "./pages-modal.tsx";

export interface AddedPicture {
  uri: string;
  width: number;
  height: number;
  from?: PickedPage;
}

/** Upright and in a format the engine and the app can show, at most page size. */
export async function takeIn(files: readonly Pick<PickedImage, "uri">[]): Promise<AddedPicture[]> {
  const out: AddedPicture[] = [];
  for (const f of files) {
    const r = await engine.call("image.read", { uri: f.uri, name: "photo" });
    out.push({ uri: r.uri, width: r.width, height: r.height });
  }
  return out;
}

export function AddPictures({ visible, single, onClose, onScan, onAdd }: { visible: boolean; single?: boolean; onClose: () => void; /** The scanning camera instead of the phone's own. */ onScan?: () => void; onAdd: (pictures: AddedPicture[]) => void }) {
  const { t } = useApp();
  const [pages, setPages] = useState(false);
  // A sheet has to be gone before the next window opens.
  const after = (fn: () => void) => {
    onClose();
    setTimeout(fn, 330);
  };
  const bring = async (get: () => Promise<readonly PickedImage[]>) => {
    try {
      const files = await get();
      if (files.length > 0) onAdd(await takeIn(files));
    } catch (e) {
      toastError(t, e);
    }
  };
  return (
    <>
      <Sheet visible={visible} onClose={onClose} title={t(single ? "pi.add.one" : "pi.add")} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: "photos", label: t("pi.add.photos"), onPress: () => after(() => void bring(() => pickImages(!single))) },
            { icon: "documents", label: t("pi.add.docs"), onPress: () => after(() => setPages(true)) },
            { icon: "camera", label: t("pi.add.camera"), onPress: () => after(() => void (onScan ? onScan() : bring(async () => [await takePhoto()].filter((p): p is PickedImage => p !== null)))) },
          ]}
        />
      </Sheet>
      <PagesModal visible={pages} single={single} onClose={() => setPages(false)} onPick={(p) => onAdd(p.map((x) => ({ uri: x.uri, width: x.width, height: x.height, from: x })))} />
    </>
  );
}
