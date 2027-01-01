/** An answer as paragraphs, lists and bold words, with small numbers that open the source. */
import { useMemo } from "react";
import { View } from "react-native";
import { richText, type RichSpan } from "../lib/ai/text.ts";
import { Text } from "./ground.tsx";
import { Txt } from "./kit.tsx";
import { useTheme } from "./theme.ts";

/** `sources`: how many there are; numbers that lead nowhere are left out. */
export function RichText({ text, onCite, citeLabel, sources = 99 }: { text: string; onCite?: (n: number) => void; citeLabel?: (n: number) => string; sources?: number }) {
  const blocks = useMemo(() => richText(text).map((b) => ({ ...b, spans: b.spans.filter((s) => !s.cite || s.cite <= sources) })), [text, sources]);
  return (
    <View style={{ gap: 9 }}>
      {blocks.map((b, i) =>
        b.kind === "item" ? (
          <View key={i} style={{ flexDirection: "row", gap: 8, paddingLeft: b.level * 16 }}>
            <Txt v="body" tabular style={{ minWidth: 14 }}>
              {b.mark}
            </Txt>
            <Txt v="body" selectable style={{ flex: 1 }}>
              <Spans spans={b.spans} onCite={onCite} citeLabel={citeLabel} />
            </Txt>
          </View>
        ) : (
          <Txt key={i} v={b.kind === "heading" ? "headline" : "body"} selectable>
            <Spans spans={b.spans} onCite={onCite} citeLabel={citeLabel} />
          </Txt>
        ),
      )}
    </View>
  );
}

function Spans({ spans, onCite, citeLabel }: { spans: readonly RichSpan[]; onCite?: (n: number) => void; citeLabel?: (n: number) => string }) {
  const { c } = useTheme();
  return (
    <>
      {spans.map((s, i) =>
        s.cite ? (
          <Text
            key={i}
            accessibilityRole="link"
            accessibilityLabel={citeLabel?.(s.cite)}
            suppressHighlighting
            onPress={onCite ? () => onCite(s.cite as number) : undefined}
            style={{ color: c.primaryText, backgroundColor: c.bgSecondary, fontSize: 12, fontWeight: "700" }}
          >
            {` ${s.text} `}
          </Text>
        ) : (
          <Text key={i} style={s.bold ? { fontWeight: "700" } : undefined}>
            {s.text}
          </Text>
        ),
      )}
    </>
  );
}
