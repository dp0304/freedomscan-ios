/** Where a document says that a filing rule put it there, and offers one for all papers like it. */
import { StyleSheet, View } from "react-native";
import type { DocumentRecord } from "../../lib/library/types.ts";
import { ruleText } from "../../lib/rule-words.ts";
import { rules, useRules } from "../../native/rules.ts";
import { useApp } from "../../state/app.tsx";
import { useLibraryQuery } from "../../state/hooks.ts";
import { Icon } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { useTheme } from "../theme.ts";
import { useHue } from "../art.tsx";
import { editRule, newRule } from "./draft.ts";

function Line({ text, inset, link, onPress }: { text: string; inset: number; link?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const amber = useHue("amber").main;
  return (
    <>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: inset }} />
      <Press accessibilityRole="button" accessibilityLabel={text} onPress={onPress} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingHorizontal: inset, paddingVertical: 8 }}>
        <Icon name="smartFolder" size={19} color={link ? c.primary : amber} />
        <Txt v="secondary" weight="500" color={link ? c.primary : c.text} style={{ flex: 1 }}>
          {text}
        </Txt>
        <Icon name="chevron" size={18} color={c.textTertiary} />
      </Press>
    </>
  );
}

/** In the note about a new paper: a rule of the user's put it here. A tap opens it. */
export function RuleNote({ id }: { id: string }) {
  const { t } = useApp();
  const k = useRules().find((x) => x.rule.id === id);
  return k ? <Line text={t("ru.by")} inset={14} onPress={() => editRule(k)} /> : null;
}

/** Below the folder of a document: the rule that such papers go there by, or one made from it. */
export function RuleLink({ doc }: { doc: DocumentRecord }) {
  const { t, i18n, library } = useApp();
  const kept = useRules();
  const like = useLibraryQuery(() => rules.like(doc), [library, doc.id, doc.folderPath, doc.type, doc.updatedAt, kept], null as Awaited<ReturnType<typeof rules.like>>);
  if (!like) return null;
  const { has } = like;
  return has ? <Line text={t("ru.link", { what: ruleText(i18n, has.rule) })} inset={16} onPress={() => editRule(has)} /> : <Line text={t("ru.like")} inset={16} link onPress={() => newRule(like)} />;
}
