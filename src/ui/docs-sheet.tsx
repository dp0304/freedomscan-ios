/** Adding saved documents to something (a merge, a transfer): the searchable list with ticks, over the screen. */
import { useEffect, useState } from "react";
import { Modal } from "react-native";
import type { ListedDocument } from "../lib/library/types.ts";
import { useApp } from "../state/app.tsx";
import { DocPicker } from "./doc-picker.tsx";
import { Canvas } from "./ground.tsx";
import { BottomBar, Button } from "./kit.tsx";
import { NavBar } from "./nav-bar.tsx";

export function DocsSheet({ visible, title, exclude, onAdd, onClose }: { visible: boolean; title: string; exclude?: readonly string[]; onAdd: (docs: ListedDocument[]) => void; onClose: () => void }) {
  const { t } = useApp();
  const [picked, setPicked] = useState<ListedDocument[]>([]);
  useEffect(() => {
    if (visible) setPicked([]);
  }, [visible]);
  const toggle = (d: ListedDocument) => setPicked((now) => (now.some((x) => x.id === d.id) ? now.filter((x) => x.id !== d.id) : [...now, d]));
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Canvas>
        <NavBar icon="close" title={title} onBack={onClose} />
        <DocPicker picked={picked.map((d) => d.id)} exclude={exclude} onPick={toggle} />
        <BottomBar>
          <Button
            title={t("cv.add.n", { count: picked.length })}
            disabled={picked.length === 0}
            onPress={() => {
              onAdd(picked);
              onClose();
            }}
          />
        </BottomBar>
      </Canvas>
    </Modal>
  );
}
