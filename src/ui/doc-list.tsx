/**
 * Long lists of documents: rows that lie together like one card, with month headings once a list is long enough
 * to get lost in. Cells take plain values, so that a change draws the documents it is about and no others.
 */
import { memo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { sortDay } from "../lib/doc-line.ts";
import type { DocStatusKind } from "../lib/doc-status.ts";
import type { ListedDocument, SortKey } from "../lib/library/types.ts";
import { DocLine, SelectDot } from "./doc-row.tsx";
import { Surface } from "./ground.tsx";
import { Txt } from "./kit.tsx";
import { cardRadius, pageInset, SEAM, useTheme } from "./theme.ts";

export type DocItem = { kind: "month"; key: string; label: string } | { kind: "doc"; key: string; doc: ListedDocument; first: boolean; last: boolean };

const MONTHS_FROM = 12;

/** `month` names a month given as its first day; without it, and sorted by name, there are no headings. */
export function docItems(docs: readonly ListedDocument[], sort: SortKey, month?: (firstDay: string) => string): DocItem[] {
  const out: DocItem[] = [];
  const months = month !== undefined && sort !== "title" && docs.length >= MONTHS_FROM;
  let now = "";
  for (const doc of docs) {
    const m = sortDay(doc, sort).slice(0, 7);
    const starts = months && m !== now;
    const prev = out[out.length - 1];
    if (starts) {
      if (prev?.kind === "doc") prev.last = true;
      now = m;
      out.push({ kind: "month", key: `m${m}`, label: month(`${m}-01`) });
    }
    out.push({ kind: "doc", key: doc.id, doc, first: starts || out.length === 0, last: false });
  }
  const end = out[out.length - 1];
  if (end?.kind === "doc") end.last = true;
  return out;
}

export function MonthLabel({ label, first }: { label: string; first: boolean }) {
  const { c } = useTheme();
  return (
    <Txt v="footnote" weight="500" color={c.textTertiary} style={{ paddingHorizontal: pageInset + 4, paddingTop: first ? 0 : 18, paddingBottom: 8 }}>
      {label}
    </Txt>
  );
}

/** One of the rows that lie together like one card. */
export function ListCell({ first, last, on, children }: { first: boolean; last: boolean; on?: boolean; children: ReactNode }) {
  const { c } = useTheme();
  const top = first ? cardRadius : 0;
  const bottom = last ? cardRadius : 0;
  return (
    <Surface style={{ marginHorizontal: pageInset, marginTop: first ? 0 : SEAM, backgroundColor: on ? c.primarySubtle : c.surface, borderTopLeftRadius: top, borderTopRightRadius: top, borderBottomLeftRadius: bottom, borderBottomRightRadius: bottom, overflow: "hidden" }}>
      {first ? null : <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 82, marginRight: 14 }} />}
      {children}
    </Surface>
  );
}

/** One row. `onToggle`: a long press selects; while `selecting`, a tap does too. Without it the row opens its document and its menu. */
export const DocCell = memo(function DocCell({
  doc,
  sort,
  when,
  known,
  first,
  last,
  selecting = false,
  on = false,
  onToggle,
}: {
  doc: ListedDocument;
  /** The order of the list; its day stands in the row. */
  sort: SortKey;
  /** In place of that day: when something is due. */
  when?: string;
  /** The status every document of the list has. */
  known?: DocStatusKind["kind"];
  first: boolean;
  last: boolean;
  selecting?: boolean;
  on?: boolean;
  onToggle?: (id: string) => void;
}) {
  const toggle = onToggle ? () => onToggle(doc.id) : undefined;
  return (
    <ListCell first={first} last={last} on={on}>
      <DocLine
        doc={doc}
        sort={sort}
        when={when}
        known={known}
        selected={on}
        onLongPress={toggle}
        onPress={selecting ? toggle : undefined}
        trailing={
          selecting ? (
            <View style={{ paddingRight: 10 }}>
              <SelectDot on={on} />
            </View>
          ) : undefined
        }
      />
    </ListCell>
  );
});
