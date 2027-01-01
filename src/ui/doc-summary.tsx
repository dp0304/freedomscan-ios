/**
 * The card above a document's pages: what it is, where it was filed, and the two things that count about it. Small on
 * purpose, the paper comes first; a tap opens everything that was read. What the app is not sure of asks for an OK.
 */
import { useSyncExternalStore } from "react";
import { View } from "react-native";
import { keyFacts } from "../lib/key-facts.ts";
import { updateDocumentMeta } from "../lib/library/documents.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import { fieldRows } from "../lib/pipeline/document.ts";
import { organizer } from "../native/organize.ts";
import { labelsOf } from "../native/quick-save.ts";
import { useApp } from "../state/app.tsx";
import { HueTile } from "./art.tsx";
import { docTypeHue, docTypeIcon } from "./glyphs.ts";
import { Surface } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { Button, StatusPill, Txt } from "./kit.tsx";
import { Press } from "./press.tsx";
import { NextReminder, nextReminder } from "./reminders.tsx";
import { RuleNote } from "./rules/rule-note.tsx";
import { radius, useTheme } from "./theme.ts";

export function DocSummary({ doc, onDetails }: { doc: DocumentRecord; onDetails: () => void }) {
  const { t, i18n, deps, refresh } = useApp();
  const { c, shadow } = useTheme();
  const filed = useSyncExternalStore(organizer.subscribe, () => organizer.result(doc.id));
  const next = nextReminder(doc.meta.reminders);
  const facts = keyFacts(doc.type, fieldRows(doc.meta, labelsOf(i18n, doc.type)), [doc.title, doc.documentDate, next === null ? null : doc.meta.reminders[next]?.dueDate]);
  if (!filed && !doc.needsReview && next === null && facts.length === 0) return null;

  const accept = async () => {
    organizer.seen(doc.id);
    if (deps) await updateDocumentMeta(doc.id, { needsReview: false }, deps);
    refresh();
  };
  return (
    <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Press accessibilityRole="button" accessibilityLabel={`${t("dp.details")}: ${i18n.docType(doc.type)}, ${doc.folderPath}`} onPress={onDetails} feedback="highlight" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14, paddingRight: 12, paddingTop: 12, paddingBottom: facts.length > 0 ? 8 : 12 }}>
          <HueTile icon={docTypeIcon(doc.type)} hue={docTypeHue(doc.type)} size={36} />
          <View style={{ flex: 1, gap: 1 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 2 }}>
              <Txt v="callout" weight="600" lines={1}>
                {i18n.docType(doc.type)}
              </Txt>
              {doc.needsReview ? <StatusPill tone="warning" label={t("m.docs.filter.toSort")} /> : filed ? <StatusPill tone="success" icon="check" label={t("dp.sorted")} /> : null}
            </View>
            <Txt v="footnote" color={c.textSecondary} lines={1}>
              {doc.folderPath.split("/").join(" › ")}
            </Txt>
          </View>
          {doc.needsReview ? null : <Icon name="chevron" size={20} color={c.textTertiary} />}
        </Press>
        {doc.needsReview ? <Button kind="tonal" size="sm" icon="check" title={t("dp.confirm.ok")} style={{ marginRight: 14 }} onPress={() => void accept()} /> : null}
      </View>
      {facts.length > 0 ? (
        <Press accessibilityRole="button" accessibilityLabel={facts.map((r) => `${r.label}: ${r.display}`).join(", ")} onPress={onDetails} feedback="highlight" style={{ flexDirection: "row", gap: 14, paddingHorizontal: 14, paddingBottom: 13 }}>
          {facts.map((r) => (
            <View key={r.key} style={{ flex: 1 }}>
              <Txt v="caption" color={c.textTertiary} lines={1} style={{ letterSpacing: 0 }}>
                {r.label}
              </Txt>
              <Txt v="secondary" weight="600" lines={2} tabular>
                {r.display}
              </Txt>
            </View>
          ))}
          {facts.length === 1 ? <View style={{ flex: 1 }} /> : null}
        </Press>
      ) : null}
      {filed?.rule ? <RuleNote id={filed.rule} /> : null}
      <NextReminder doc={doc} />
    </Surface>
  );
}
