/** The pages of a document in a row: choose the one to work on, or the ones a tool applies to. */
import { useEffect, useRef } from "react";
import { FlatList, View, type FlatList as FlatListType } from "react-native";
import type { PageState } from "../native/docs.ts";
import { useApp } from "../state/app.tsx";
import { usePageUri } from "../state/docs.ts";
import { SelectDot } from "./doc-row.tsx";
import { Txt } from "./kit.tsx";
import { PaperThumb } from "./paper.tsx";
import { Press } from "./press.tsx";
import { pageInset, radius, useTheme } from "./theme.ts";
import { fitBox } from "./zoom.tsx";

const W = 74;
const H = 104;

export function PageStrip({
  docId,
  pages,
  mode,
  value,
  onChange,
  inset = pageInset,
}: {
  docId: string;
  pages: readonly PageState[];
  /** `one`: the page in view; `many`: ticks. */
  mode: "one" | "many";
  /** Page keys. */
  value: readonly string[];
  onChange: (keys: string[]) => void;
  inset?: number;
}) {
  const list = useRef<FlatListType<PageState>>(null);
  const at = mode === "one" ? pages.findIndex((p) => p.key === value[0]) : -1;
  useEffect(() => {
    if (at >= 0) list.current?.scrollToIndex({ index: at, viewPosition: 0.5, animated: true });
  }, [at]);
  if (pages.length < 2) return null;
  return (
    <FlatList
      ref={list as never}
      horizontal
      data={pages as PageState[]}
      keyExtractor={(p) => p.key}
      extraData={value}
      getItemLayout={(_d, i) => ({ length: W + 8, offset: inset + (W + 8) * i, index: i })}
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: inset, paddingVertical: 4 }}
      renderItem={({ item, index }) => (
        <StripPage
          docId={docId}
          page={item}
          index={index}
          total={pages.length}
          mode={mode}
          on={value.includes(item.key)}
          onPress={() => {
            if (mode === "one") onChange([item.key]);
            else onChange(value.includes(item.key) ? value.filter((k) => k !== item.key) : pages.filter((p) => p.key === item.key || value.includes(p.key)).map((p) => p.key));
          }}
        />
      )}
    />
  );
}

function StripPage({ docId, page, index, total, mode, on, onPress }: { docId: string; page: PageState; index: number; total: number; mode: "one" | "many"; on: boolean; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const uri = usePageUri(docId, page, "thumb");
  const box = fitBox(page.width / page.height, W - 14, H - 32);
  return (
    <Press ground={on ? "surface" : undefined}
      accessibilityRole={mode === "many" ? "checkbox" : "tab"}
      accessibilityLabel={t("common.pageOf", { page: index + 1, total })}
      accessibilityState={mode === "many" ? { checked: on } : { selected: on }}
      onPress={onPress}
      ripple={false}
      style={{ width: W, height: H, marginRight: 8, borderRadius: radius.md, alignItems: "center", backgroundColor: on ? c.primarySubtle : "transparent", boxShadow: on ? `0 0 0 2px ${c.primary}` : undefined }}
    >
      <View style={{ height: H - 24, alignItems: "center", justifyContent: "center", paddingTop: 6 }}>
        <PaperThumb uri={uri} width={box.w} maxHeight={box.h} aspect={page.width / page.height} seed={page.key} />
      </View>
      <Txt v="caption" tabular color={on ? c.primaryText : c.textTertiary} weight={on ? "600" : "500"} style={{ letterSpacing: 0 }}>
        {String(index + 1)}
      </Txt>
      {mode === "many" ? (
        <View style={{ position: "absolute", right: 4, top: 4 }}>
          <SelectDot on={on} size={20} />
        </View>
      ) : null}
    </Press>
  );
}
