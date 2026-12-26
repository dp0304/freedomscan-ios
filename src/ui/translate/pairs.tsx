/** Original and translation one below the other, sentence by sentence: menus, labels, phrases to say. */
import { FlatList, StyleSheet, View } from "react-native";
import type { Piece, Texts } from "../../lib/translate/page.ts";
import { useApp } from "../../state/app.tsx";
import { AiNote } from "../ai.tsx";
import { useColumn } from "../column.tsx";
import { IconButton, Txt } from "../kit.tsx";
import { pageInset, useTheme } from "../theme.ts";

export function Pairs({ pieces, texts, note, onSpeak, onCopy }: { pieces: readonly Piece[]; texts: Texts; /** Made by an AI service. */ note: boolean; onSpeak?: (text: string) => void; onCopy: (text: string) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  // Numbers and codes are the same in every language.
  const list = pieces.filter((p) => texts[p.id] !== undefined && texts[p.id] !== p.text.trim());
  return (
    <FlatList
      data={list}
      keyExtractor={(p) => p.id}
      style={{ flex: 1, backgroundColor: c.surface }}
      contentContainerStyle={{ paddingBottom: 20, paddingHorizontal: side }}
      initialNumToRender={12}
      ListFooterComponent={note && list.length > 0 ? <AiNote /> : undefined}
      renderItem={({ item: p, index }) => {
        const text = texts[p.id]!;
        return (
          <View style={{ flexDirection: "row", alignItems: "center", marginLeft: pageInset, paddingRight: 6, paddingVertical: 12, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: c.border }}>
            <View style={{ flex: 1, gap: 3 }}>
              <Txt v={p.kind === "heading" ? "headline" : "callout"} weight={p.kind === "heading" ? "600" : "500"} selectable>
                {text}
              </Txt>
              <Txt v="footnote" color={c.textSecondary} selectable>
                {p.text}
              </Txt>
            </View>
            {onSpeak ? <IconButton icon="speak" label={`${t("rd.listen")}: ${text}`} size={44} color={c.textTertiary} onPress={() => onSpeak(text)} /> : null}
            <IconButton icon="copy" label={`${t("rd.copy.some")}: ${text}`} size={44} color={c.textTertiary} onPress={() => onCopy(text)} />
          </View>
        );
      }}
    />
  );
}
