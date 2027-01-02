/**
 * Papers as they lie on a table: the page itself, its name, and one line about it. No card, no frame. The home screen has
 * three in a row, "What do you want to do?" two larger ones.
 */
import { memo } from "react";
import { amountOf } from "../lib/home.ts";
import { splitName } from "../lib/doc-line.ts";
import type { AppI18n } from "../lib/i18n/index.ts";
import type { ListedDocument } from "../lib/library/types.ts";
import { daysBetween, parseIsoDate } from "../lib/time.ts";
import { formatFieldValue } from "../lib/pipeline/document.ts";
import { labelsOf } from "../native/quick-save.ts";
import { useApp } from "../state/app.tsx";
import { cameIn, Marks, openDoc, openMenu, useDocTrouble, usePagePicture, useThumbUri } from "./doc-row.tsx";
import { Surface, View } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { Txt } from "./kit.tsx";
import { PaperThumb } from "./paper.tsx";
import { Press, spokenActions } from "./press.tsx";
import { isCjkText, radius, useTheme } from "./theme.ts";

/** "7 天后到期". */
export function dueWord(i18n: AppI18n, due: string, now = new Date()): string {
  const day = parseIsoDate(due);
  return i18n.t("hm.due", { days: day ? Math.max(0, daysBetween(now, day)) : 0 });
}

/** The one line: when it is due, what it costs, or when it came in. */
export function useUnderName(doc: ListedDocument, due?: string): { text: string; urgent: boolean } {
  const { i18n } = useApp();
  const trouble = useDocTrouble(doc);
  if (due) return { text: dueWord(i18n, due), urgent: true };
  if (trouble) return { text: trouble, urgent: true };
  const sum = amountOf(doc);
  return { text: sum ? formatFieldValue(sum, "money", labelsOf(i18n, doc.type)) : cameIn(i18n, doc.capturedAt), urgent: false };
}

export const ShelfPaper = memo(function ShelfPaper({
  doc,
  width,
  height,
  due,
  terms,
  found,
  onOpen,
}: {
  doc: ListedDocument;
  width: number;
  /** A longer page shows its top; a lower one stands on the line of the others. */
  height: number;
  due?: string;
  /** Words to mark. */
  terms?: readonly string[];
  /** The line of the page a word was found on, in place of the other one. */
  found?: string | null;
  onOpen?: (doc: ListedDocument) => void;
}) {
  const { t } = useApp();
  const { c } = useTheme();
  const uri = useThumbUri();
  const sharp = usePagePicture(doc);
  const line = useUnderName(doc, due);
  const { name } = splitName(doc.title);
  const large = width > 150;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={[doc.title, found ?? line.text, doc.sensitivity === "sensitive" ? t("sensitivity.sensitive") : null].filter(Boolean).join(", ")}
      {...spokenActions([{ label: t("common.more"), run: () => openMenu(doc.id) }])}
      onPress={() => (onOpen ? onOpen(doc) : openDoc(doc.id))}
      onLongPress={() => openMenu(doc.id)}
      ripple={false}
      scaleOnAndroid
      style={{ width }}
    >
      <View style={{ height, justifyContent: "flex-end" }}>
        <PaperThumb uri={uri(doc)} width={width} crop={height} sharp={sharp} seed={doc.id} />
        {doc.sensitivity === "sensitive" ? (
          <Surface style={{ position: "absolute", right: 6, bottom: 6, width: 22, height: 22, borderRadius: radius.full, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
            <Icon name="lock" size={13} color={c.textSecondary} />
          </Surface>
        ) : null}
      </View>
      <Txt v="secondary" weight="500" lines={2} style={{ marginTop: large ? 10 : 7, ...(large ? { fontSize: 17, lineHeight: isCjkText() ? 26 : 23 } : null) }}>
        <Marks text={name} terms={terms} whole />
      </Txt>
      <Txt v={large ? "secondary" : "footnote"} weight={line.urgent && !found ? "500" : undefined} color={line.urgent && !found ? c.warning : c.textSecondary} lines={found ? 2 : 1} tabular>
        {found ? <Marks text={found} terms={terms} /> : line.text}
      </Txt>
    </Press>
  );
});
