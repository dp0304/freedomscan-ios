/** Pages of saved documents as pictures for a tool: first the document, then its pages. */
import { useMemo, useState } from "react";
import { FlatList, Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ListedDocument } from "../../lib/library/types.ts";
import { docs, type PageState } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import { useDocument, usePageUri } from "../../state/docs.ts";
import { BUTTON_COLUMN, useColumn } from "../column.tsx";
import { DocPicker } from "../doc-picker.tsx";
import { SelectDot } from "../doc-row.tsx";
import { toastError } from "../errors.ts";
import { Canvas, Surface } from "../ground.tsx";
import { Button, Txt } from "../kit.tsx";
import { NavBar } from "../nav-bar.tsx";
import { PaperThumb } from "../paper.tsx";
import { Press } from "../press.tsx";
import { pageInset, useTheme } from "../theme.ts";
import { fitBox } from "../zoom.tsx";

export interface PickedPage {
  docId: string;
  key: string;
  uri: string;
  width: number;
  height: number;
  /** Paper resolution of the page, for true sizes. */
  dpi?: number;
}

export function PagesModal({ visible, single, onClose, onPick }: { visible: boolean; /** One page is enough: a tap takes it. */ single?: boolean; onClose: () => void; onPick: (pages: PickedPage[], doc: ListedDocument) => void }) {
  const { t } = useApp();
  const [doc, setDoc] = useState<ListedDocument | null>(null);
  const close = () => {
    setDoc(null);
    onClose();
  };
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => (doc ? setDoc(null) : close())} statusBarTranslucent navigationBarTranslucent>
      <Canvas>
        {doc ? (
          <Pages
            key={doc.id}
            doc={doc}
            single={single}
            onBack={() => setDoc(null)}
            onPick={(pages) => {
              onPick(pages, doc);
              close();
            }}
          />
        ) : (
          <>
            <NavBar title={t("pi.pick.doc")} icon="close" onBack={close} />
            <DocPicker onPick={setDoc} />
          </>
        )}
      </Canvas>
    </Modal>
  );
}

function Pages({ doc, single, onBack, onPick }: { doc: ListedDocument; single?: boolean; onBack: () => void; onPick: (pages: PickedPage[]) => void }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const { width, side, window } = useColumn();
  const open = useDocument(doc.id);
  const pages = open?.state.pages ?? [];
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const columns = width > 560 ? 5 : 3;
  const cell = (width - pageInset * 2 - 12 * (columns - 1)) / columns;
  const all = chosen.length === pages.length && pages.length > 0;
  const take = async (keys: readonly string[]) => {
    if (busy) return;
    setBusy(true);
    try {
      const out: PickedPage[] = [];
      for (const key of keys) {
        const p = pages.find((x) => x.key === key);
        const r = await docs.ensurePageImage(doc.id, key);
        out.push({ docId: doc.id, key, uri: r.uri, width: r.width, height: r.height, ...(p?.dpi ? { dpi: p.dpi } : {}) });
      }
      onPick(out);
    } catch (e) {
      toastError(t, e, doc.title);
    } finally {
      setBusy(false);
    }
  };
  const order = useMemo(() => new Map(chosen.map((k, i) => [k, i])), [chosen]);
  return (
    <>
      <NavBar
        title={doc.title}
        subtitle={t("common.pages", { count: pages.length })}
        onBack={onBack}
        actions={single || pages.length < 2 ? undefined : <Button kind="text" size="sm" title={t(all ? "pi.pick.none" : "common.selectAll")} onPress={() => setChosen(all ? [] : pages.map((p) => p.key))} style={{ marginRight: 8 }} />}
      />
      <FlatList
        data={pages as PageState[]}
        key={columns}
        numColumns={columns}
        keyExtractor={(p) => p.key}
        extraData={order}
        columnWrapperStyle={{ gap: 12 }}
        contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: insets.bottom + 110, gap: 14 }}
        renderItem={({ item, index }) => (
          <Cell
            docId={doc.id}
            page={item}
            index={index}
            width={cell}
            at={single ? undefined : (order.get(item.key) ?? -1)}
            onPress={() => (single ? void take([item.key]) : setChosen((v) => (v.includes(item.key) ? v.filter((k) => k !== item.key) : [...v, item.key])))}
          />
        )}
      />
      {single ? null : (
        <View style={{ position: "absolute", left: Math.max(pageInset, (window - BUTTON_COLUMN) / 2), right: Math.max(pageInset, (window - BUTTON_COLUMN) / 2), bottom: Math.max(insets.bottom, 12) + 4 }}>
          <Button kind="hero" title={t("pi.pick.add", { count: chosen.length })} disabled={chosen.length === 0} loading={busy} onPress={() => void take(chosen)} />
        </View>
      )}
    </>
  );
}

function Cell({ docId, page, index, width, at, onPress }: { docId: string; page: PageState; index: number; width: number; /** Place in the choice, -1 = not chosen; undefined: no marks. */ at?: number; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const uri = usePageUri(docId, page, "thumb");
  const h = Math.round(width * 1.3);
  const box = fitBox(page.width / page.height, width - 12, h - 12);
  const on = at !== undefined && at >= 0;
  return (
    <Press accessibilityRole={at === undefined ? "button" : "checkbox"} accessibilityLabel={t("pi.pick.page", { page: index + 1 })} accessibilityState={at === undefined ? undefined : { checked: on }} onPress={onPress} ripple={false} scaleOnAndroid style={{ width, alignItems: "center", gap: 5 }}>
      <Surface on={on ? "surface" : undefined} collapsable={false} style={{ width, height: h, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.primarySubtle : "transparent" }}>
        <PaperThumb uri={uri} width={box.w} maxHeight={box.h} seed={page.key} />
        {at === undefined ? null : (
          <View style={{ position: "absolute", right: 8, top: 8 }}>
            <SelectDot on={on} index={on ? at + 1 : undefined} />
          </View>
        )}
      </Surface>
      <Txt v="caption" color={on ? c.primaryText : c.textTertiary} tabular>
        {index + 1}
      </Txt>
    </Press>
  );
}
