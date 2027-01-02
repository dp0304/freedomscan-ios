/**
 * Documents as paper (spec › Document thumbnail, › Mobile screens): list rows and grid cards (paper in a well).
 * A row gives its width to the name: the day the list is sorted by, the pages and what is still to do stand under it,
 * everything one can do with the document is behind one button.
 */
import type { SyncState } from "@freedomscan/schema";
import { router } from "expo-router";
import { memo, useEffect, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { syncWord } from "../lib/backup-words.ts";
import { docLineText, splitName, type DocLineText } from "../lib/doc-line.ts";
import { docStatusOf, type DocStatusKind } from "../lib/doc-status.ts";
import { keepName } from "../lib/even-lines.ts";
import { atStart, type AppI18n } from "../lib/i18n/index.ts";
import { docThumbUri, pagePictureUri } from "../lib/library/pages.ts";
import type { ListedDocument, SortKey } from "../lib/library/types.ts";
import { hasWords, markHits } from "../lib/search.ts";
import { daysBetween } from "../lib/time.ts";
import { useApp, useSyncState } from "../state/app.tsx";
import { Surface, Text, View } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { IconButton, Txt } from "./kit.tsx";
import { PaperThumb, Well } from "./paper.tsx";
import { Press, spokenActions } from "./press.tsx";
import { sheets } from "./sheet-store.ts";
import { SYNC_TONE } from "./sync-badge.tsx";
import { radius, useTheme, type TextVariant } from "./theme.ts";

export { docDate } from "../lib/doc-line.ts";

export const openDoc = (id: string) => router.push({ pathname: "/document/[id]", params: { id } });
export const openMenu = (id: string) => sheets.open({ kind: "doc", id });

export function useThumbUri(): (doc: Pick<ListedDocument, "id" | "updatedAt" | "versionNumber">) => string | null {
  const { library } = useApp();
  return (doc) => (library ? docThumbUri(library.files, doc) : null);
}

/** The first page with all its pixels, for a paper that stands large. Null until it is known, and where there is only the thumbnail. */
export function usePagePicture(doc: Pick<ListedDocument, "id" | "updatedAt" | "versionNumber">): string | null {
  const { library } = useApp();
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    if (!library) return;
    let alive = true;
    void pagePictureUri(library.files, doc).then((uri) => alive && setPicture(uri));
    return () => void (alive = false);
  }, [library, doc.id, doc.updatedAt, doc.versionNumber]);
  return picture;
}

function useDocSync(doc: ListedDocument): SyncState | null {
  const s = useSyncState(doc.id);
  return s === "synced" ? null : s;
}

type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

/** Label and tone for the document's one status (`docStatusOf` decides which). `known`: the list is about it, no row needs to say so. */
function docStatus(doc: ListedDocument, sync: SyncState | null, t: (key: string) => string, known?: DocStatusKind["kind"]): { label: string; tone: StatusTone } | null {
  const s = docStatusOf(doc, sync);
  if (!s || s.kind === known) return null;
  if (s.kind === "sync") return { label: t(syncWord(s.state)), tone: SYNC_TONE[s.state] };
  return s.kind === "toSort" ? { label: t("m.docs.filter.toSort"), tone: "warning" } : { label: t("m.docs.filter.pendingPdf"), tone: "neutral" };
}

/** A backup that failed, or two versions that wait for a decision: the only states worth a word under a paper on the home screen. */
export function useDocTrouble(doc: ListedDocument): string | null {
  const { t } = useApp();
  const s = useDocSync(doc);
  return s === "conflict" || s === "failed" ? t(syncWord(s)) : null;
}

/** What a screen reader hears for a document: title, meta, status, sensitivity. */
function docA11yLabel(doc: ListedDocument, meta: string, status: { label: string } | null, t: (key: string) => string): string {
  return [doc.title, meta, status?.label, doc.sensitivity === "sensitive" ? t("sensitivity.sensitive") : null].filter(Boolean).join(", ");
}

/** The status as a coloured dot and a word in the line under the name. */
function InlineStatus({ status }: { status: { label: string; tone: StatusTone } | null }) {
  const { c } = useTheme();
  if (!status) return null;
  const color = { neutral: c.textSecondary, info: c.primaryText, success: c.success, warning: c.warning, danger: c.danger }[status.tone];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, maxWidth: "100%" }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Txt v="footnote" weight="500" color={color} lines={1} style={{ flexShrink: 1 }}>
        {status.label}
      </Txt>
    </View>
  );
}

/** "今天 13:51" while it is fresh, then the day alone. */
export const cameIn = (i18n: AppI18n, at: string): string => (Math.abs(daysBetween(new Date(at), new Date())) <= 1 ? atStart(i18n.moment(at)) : i18n.day(at));
/** A day a document tells itself. It may lie in another year, however near: "1月1日" would be read as the one of this year. */
export const ownDay = (i18n: AppI18n, day: string): string => (day.startsWith(String(new Date().getFullYear())) ? i18n.day(day) : i18n.date(day));
const dayText = (i18n: AppI18n, doc: ListedDocument, line: DocLineText): string => (line.added ? cameIn(i18n, doc.capturedAt) : ownDay(i18n, line.day));

/** Text with the words that were looked for marked like with a highlighter. `whole`: a name, which goes on to its second line with a whole word. */
export function Marks({ text, terms, whole }: { text: string; terms: readonly string[] | undefined; whole?: boolean }) {
  const { c } = useTheme();
  if (!terms?.length) return whole ? keepName(text) : text;
  return markHits(text, terms).map((p, i) => {
    const shown = whole ? keepName(p.text) : p.text;
    return p.hit ? (
      <Text key={i} style={{ color: c.primaryText, backgroundColor: c.primarySubtleStrong, fontWeight: "600" }}>
        {shown}
      </Text>
    ) : (
      shown
    );
  });
}

/** The name of a document. A day at its start stands back behind the words that tell it from the others. */
export function DocName({ line, v, weight, lines = 2, terms }: { line: Pick<DocLineText, "lead" | "name">; v: TextVariant; weight: "500" | "600"; lines?: number; terms?: readonly string[] }) {
  const { c } = useTheme();
  return (
    <Txt v={v} weight={weight} lines={lines}>
      {line.lead ? (
        <Text style={{ color: c.textTertiary, fontWeight: "400", fontVariant: ["tabular-nums"] }}>
          <Marks text={line.lead} terms={terms} />{" "}
        </Text>
      ) : null}
      <Marks text={line.name} terms={terms} whole />
    </Txt>
  );
}

/** Grid card: the paper sits in a `tray`; title (`subhead` 500, 2 lines) and meta under it. */
export const DocGridCard = memo(function DocGridCard({
  doc,
  width,
  sort = "captured_at",
  when,
  known,
  onPress,
  onLongPress,
  selected,
  selecting,
}: {
  doc: ListedDocument;
  width: number;
  /** The order of the list: its day is the one shown. */
  sort?: SortKey;
  /** Shown in place of that day: when something is due. */
  when?: string;
  known?: DocStatusKind["kind"];
  onPress?: () => void;
  onLongPress?: () => void;
  selected?: boolean;
  /** Shows a selection mark on the paper. */
  selecting?: boolean;
}) {
  const { i18n, t } = useApp();
  const { c } = useTheme();
  const uri = useThumbUri();
  const status = docStatus(doc, useDocSync(doc), t, known);
  const line = docLineText(doc, sort);
  const day = when ?? dayText(i18n, doc, line);
  const wellH = Math.round(width * 1.08);
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={docA11yLabel(doc, day, status, t)}
      accessibilityState={{ selected }}
      {...(onLongPress ? {} : spokenActions([{ label: t("common.more"), run: () => openMenu(doc.id) }]))}
      onPress={onPress ?? (() => openDoc(doc.id))}
      onLongPress={onLongPress ?? (() => openMenu(doc.id))}
      style={{ width, gap: 8, borderRadius: radius.md, overflow: Platform.OS === "android" ? "hidden" : undefined }}
    >
      <Well height={wellH} selected={selected}>
        <PaperThumb uri={uri(doc)} width={width - 44} maxHeight={wellH - 32} pages={doc.pages} seed={doc.id} showCount countLabel={String(doc.pages)} />
        {doc.sensitivity === "sensitive" ? (
          <Surface style={{ position: "absolute", right: 8, top: 8, width: 24, height: 24, borderRadius: 12, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
            <Icon name="lock" size={14} color={c.textSecondary} />
          </Surface>
        ) : null}
        {selecting ? (
          <View style={{ position: "absolute", left: 10, top: 10 }}>
            <SelectDot on={Boolean(selected)} />
          </View>
        ) : null}
      </Well>
      <View style={{ paddingHorizontal: 2, gap: 2 }}>
        <DocName line={line} v="subhead" weight="500" />
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 }}>
          <Txt v="footnote" color={c.textTertiary} lines={1} tabular>
            {day}
          </Txt>
          <InlineStatus status={status} />
        </View>
      </View>
    </Press>
  );
});

/** Document line of lists: page picture, the whole name, one line about it, and one button for everything one can do with it. */
export const DocLine = memo(function DocLine({
  doc,
  sort = "captured_at",
  when,
  urgent,
  known,
  terms,
  found,
  place,
  still,
  onPress,
  onLongPress,
  trailing,
  selected,
}: {
  doc: ListedDocument;
  /** The order of the list: its day is the one shown. */
  sort?: SortKey;
  /** Shown in place of that day: when something is due. */
  when?: string;
  /** `when` is close. */
  urgent?: boolean;
  /** What all documents of this list have in common is not said again in every row. */
  known?: DocStatusKind["kind"];
  /** Words that were looked for: marked in the name and in `found`. */
  terms?: readonly string[];
  /** The line of the page they stand on. */
  found?: string | null;
  /** Says which folder the document is in. */
  place?: boolean;
  /** A document that cannot be opened from here (recycle bin). */
  still?: boolean;
  onPress?: () => void;
  /** Default: the document's menu. */
  onLongPress?: () => void;
  trailing?: ReactNode;
  selected?: boolean;
}) {
  const { i18n, t } = useApp();
  const { c } = useTheme();
  const uri = useThumbUri();
  const status = docStatus(doc, useDocSync(doc), t, known);
  const line = docLineText(doc, sort);
  const { day } = splitName(doc.title);
  // Somebody who looks for a day wants to see it where it was found.
  const lead = line.lead || (day && terms?.some((x) => hasWords(day, x)) ? day : "");
  const meta = [when ?? dayText(i18n, doc, line), doc.pages > 1 ? t("common.pages", { count: doc.pages }) : null, place ? doc.folderPath.split("/").join(" › ") : null, ...doc.tags.map((x) => `#${x}`)].filter(Boolean).join("  ·  ");
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={docA11yLabel(doc, [meta, found].filter(Boolean).join(", "), status, t)}
      accessibilityState={{ selected }}
      {...(trailing ? {} : spokenActions([{ label: t("common.more"), run: () => openMenu(doc.id) }]))}
      accessible={!still}
      disabled={still}
      onPress={onPress ?? (() => openDoc(doc.id))}
      onLongPress={onLongPress ?? (() => openMenu(doc.id))}
      feedback="highlight"
      style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 84, paddingLeft: 14, paddingRight: 6, paddingVertical: 9 }}
    >
      <View style={{ width: 54, height: 66, alignItems: "center", justifyContent: "center" }}>
        <PaperThumb uri={uri(doc)} width={50} maxHeight={62} pages={doc.pages} seed={doc.id} />
        {doc.sensitivity === "sensitive" ? (
          <Surface style={{ position: "absolute", right: -3, bottom: -2, width: 20, height: 20, borderRadius: 10, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
            <Icon name="lock" size={13} color={c.textSecondary} />
          </Surface>
        ) : null}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <DocName line={{ lead, name: line.name }} v="callout" weight="600" terms={terms} />
        {found ? (
          <Txt v="footnote" color={c.textSecondary} lines={2}>
            <Marks text={found} terms={terms} />
          </Txt>
        ) : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 10 }}>
          <Txt v="footnote" color={urgent ? c.danger : c.textTertiary} lines={1} tabular style={{ flexShrink: 1 }}>
            {meta}
          </Txt>
          <InlineStatus status={status} />
        </View>
      </View>
      {trailing ?? <IconButton icon="more" label={`${t("common.more")}, ${doc.title}`} color={c.textTertiary} size={44} onPress={() => openMenu(doc.id)} />}
    </Press>
  );
});

/** Round selection mark: a filled tick, or an open ring that stays visible on paper. */
export function SelectDot({ on, size = 24, index }: { on: boolean; size?: number; index?: number }) {
  const { c } = useTheme();
  if (!on) return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: c.borderControl, backgroundColor: c.surface, opacity: 0.94 }} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.chosen, alignItems: "center", justifyContent: "center" }}>
      {index !== undefined ? (
        <Txt v="label" color={c.onChosen} weight="700" tabular style={{ lineHeight: 16 }}>
          {String(index)}
        </Txt>
      ) : (
        <Icon name="check" size={Math.round(size * 0.7)} color={c.onChosen} />
      )}
    </View>
  );
}

