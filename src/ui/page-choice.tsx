/** Which pages a tool works on: thumbnails with ticks, on the screen itself or over it. */
import { useEffect, useState, type ReactElement } from "react";
import { FlatList, Modal, View } from "react-native";
import type { PageState } from "../native/docs.ts";
import { useApp } from "../state/app.tsx";
import { usePageUri } from "../state/docs.ts";
import { useColumn } from "./column.tsx";
import { SelectDot } from "./doc-row.tsx";
import { Canvas, Surface } from "./ground.tsx";
import { BottomBar, Button, Txt } from "./kit.tsx";
import { NavBar } from "./nav-bar.tsx";
import { PaperThumb } from "./paper.tsx";
import { Press } from "./press.tsx";
import { pageInset, useTheme } from "./theme.ts";
import { fitBox } from "./zoom.tsx";

export function PageGrid({ docId, pages, chosen, onToggle, header, bottom = 24 }: { docId: string; pages: readonly PageState[]; chosen: ReadonlySet<string>; onToggle: (key: string) => void; header?: ReactElement; bottom?: number }) {
  const { width, side } = useColumn();
  const columns = width > 560 ? 5 : 3;
  const cell = (width - pageInset * 2 - 12 * (columns - 1)) / columns;
  return (
    <FlatList
      data={pages as PageState[]}
      key={columns}
      numColumns={columns}
      keyExtractor={(p) => p.key}
      extraData={chosen}
      ListHeaderComponent={header}
      columnWrapperStyle={{ gap: 12 }}
      contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 6, paddingBottom: bottom, gap: 12 }}
      renderItem={({ item, index }) => <PageTick docId={docId} page={item} index={index} width={cell} on={chosen.has(item.key)} onPress={() => onToggle(item.key)} />}
    />
  );
}

function PageTick({ docId, page, index, width, on, onPress }: { docId: string; page: PageState; index: number; width: number; on: boolean; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const uri = usePageUri(docId, page, "thumb");
  const h = Math.round(width * 1.28);
  const box = fitBox(page.width / page.height, width - 14, h - 14);
  return (
    <Press accessibilityRole="checkbox" accessibilityLabel={t("cv.page", { page: index + 1 })} accessibilityState={{ checked: on }} onPress={onPress} ripple={false} scaleOnAndroid style={{ width, alignItems: "center", gap: 4 }}>
      <Surface on={on ? "surface" : undefined} collapsable={false} style={{ width, height: h, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.primarySubtle : "transparent" }}>
        <View style={{ opacity: on ? 1 : 0.55 }}>
          <PaperThumb uri={uri} width={box.w} maxHeight={box.h} seed={page.key} />
        </View>
        <View style={{ position: "absolute", right: 8, top: 8 }}>
          <SelectDot on={on} />
        </View>
      </Surface>
      <Txt v="caption" color={on ? c.primaryText : c.textTertiary} tabular>
        {index + 1}
      </Txt>
    </Press>
  );
}

/** The same over the whole screen. The choice counts when it is confirmed. */
export function PageChoice({ visible, docId, pages, value, onDone, onClose }: { visible: boolean; docId: string; pages: readonly PageState[]; value: readonly string[]; onDone: (keys: string[]) => void; onClose: () => void }) {
  const { t } = useApp();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(value));
  useEffect(() => {
    if (visible) setChosen(new Set(value));
  }, [visible]);
  const all = chosen.size >= pages.length;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Canvas>
        <NavBar
          icon="close"
          title={t("cv.pages")}
          subtitle={t("cv.pages.of", { count: chosen.size, total: pages.length })}
          onBack={onClose}
          actions={<Button kind="text" size="sm" title={t(all ? "cv.pages.none" : "common.selectAll")} onPress={() => setChosen(all ? new Set() : new Set(pages.map((p) => p.key)))} style={{ marginRight: 8 }} />}
        />
        <PageGrid docId={docId} pages={pages} chosen={chosen} onToggle={(key) => setChosen((s) => toggled(s, key))} />
        <BottomBar>
          <Button
            title={t("cv.pages.use", { count: chosen.size })}
            disabled={chosen.size === 0}
            onPress={() => {
              onDone(pages.filter((p) => chosen.has(p.key)).map((p) => p.key));
              onClose();
            }}
          />
        </BottomBar>
      </Canvas>
    </Modal>
  );
}

export function toggled(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}
