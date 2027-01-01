/** 協改: every place that will change, as it stands on the page. One tap leaves it as it is. */
import type { TextEdit } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { memo, useMemo, useState } from "react";
import { FlatList } from "react-native";
import { reworded, toggled, wanted, without, type Change } from "../../lib/words/changes.ts";
import { spotsOf } from "../../lib/words/plan.ts";
import type { PageState } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import type { PageText } from "../../state/doc-text.ts";
import type { OpenDocument } from "../../state/docs.ts";
import { AiNote } from "../ai.tsx";
import { useColumn } from "../column.tsx";
import { TextSheet } from "../edit-sheets.tsx";
import { Surface, View } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { BottomBar, Button, IconButton, Txt } from "../kit.tsx";
import { NavBar } from "../nav-bar.tsx";
import { PageCrop } from "../page-crop.tsx";
import { Press } from "../press.tsx";
import { onBrand, pageInset, radius, useTheme } from "../theme.ts";
import { ChangeText } from "./change.tsx";

type Row = { key: string; change: Change; edit?: TextEdit };

export function ChangeList({ open: { doc, state }, texts, changes, onChange, onApply, onBack }: { open: OpenDocument; texts: readonly PageText[]; changes: readonly Change[]; onChange: (list: Change[]) => void; onApply: () => void; onBack: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { width, side } = useColumn();
  const [editing, setEditing] = useState<{ change: string; edit: TextEdit } | null>(null);
  const rows = useMemo(() => changes.flatMap((change): Row[] => [{ key: change.id, change }, ...change.edits.map((edit) => ({ key: edit.id, change, edit }))]), [changes]);
  const spots = useMemo(() => {
    const by = new Map<string, Box[]>();
    for (const p of texts) {
      const mine = changes.flatMap((x) => x.edits).filter((e) => e.page === p.page);
      if (mine.length === 0) continue;
      for (const s of p.ocr?.layout ? spotsOf(p.ocr.layout, mine) : []) by.set(s.id, [...(by.get(s.id) ?? []), s.box]);
      for (const e of mine) if (!by.has(e.id) && e.box) by.set(e.id, [e.box]);
    }
    return by;
  }, [texts, changes]);
  const n = wanted(changes).length;
  const inner = width - 2 * pageInset;
  return (
    <>
      <NavBar title={t("aix.co.check")} subtitle={doc.title} onBack={onBack} />
      <FlatList
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={(r) => r.key}
        initialNumToRender={6}
        windowSize={7}
        contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 4, paddingBottom: 28 }}
        renderItem={({ item: { change, edit } }) =>
          edit ? (
            <Place
              docId={doc.id}
              page={state.pages[edit.page - 1]}
              several={state.pages.length > 1}
              edit={edit}
              boxes={spots.get(edit.id)}
              text={texts.find((p) => p.page === edit.page)?.text ?? ""}
              on={!change.off.has(edit.id)}
              width={inner}
              onToggle={() => onChange(toggled(changes, change.id, edit.id))}
              onEdit={() => setEditing({ change: change.id, edit })}
            />
          ) : (
            <View style={{ paddingTop: 18, paddingBottom: 8, gap: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <View style={{ flex: 1, gap: 2 }}>
                  {change.to === null ? (
                    <Txt v="headline" header lines={3}>
                      {change.from}
                    </Txt>
                  ) : (
                    <ChangeText before={change.from} after={change.to} lines={2} />
                  )}
                </View>
                <IconButton icon="close" size={44} label={t("aix.co.unset")} color={c.textSecondary} onPress={() => onChange(without(changes, change.id))} style={{ marginRight: -10 }} />
              </View>
              {change.note ? (
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Icon name="info" size={16} color={c.warning} />
                  <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
                    {change.note}
                  </Txt>
                </View>
              ) : null}
            </View>
          )
        }
        ListFooterComponent={changes.some((x) => x.ai) ? <AiNote /> : undefined}
      />
      <BottomBar>
        <Button kind="hero" title={t("aix.co.apply", { count: n })} disabled={n === 0} onPress={onApply} />
      </BottomBar>
      <TextSheet
        visible={editing !== null}
        title={t("aix.co.to")}
        initial={editing?.edit.after ?? ""}
        allowEmpty
        multiline={(editing?.edit.after?.length ?? 0) > 24}
        saveLabel={t("common.done")}
        onClose={() => setEditing(null)}
        onSave={(v) => editing && onChange(reworded(changes, editing.change, editing.edit.id, v))}
      />
    </>
  );
}

/** The words around a place, for pages whose lines have no places of their own. */
const around = (text: string, e: TextEdit): [string, string] => [text.slice(Math.max(0, e.start - 18), e.start).split("\n").at(-1) ?? "", text.slice(e.end, e.end + 18).split("\n")[0] ?? ""];

const Place = memo(function Place({ docId, page, several, edit, boxes, text, on, width, onToggle, onEdit }: { docId: string; page?: PageState; several: boolean; edit: TextEdit; boxes?: Box[]; text: string; on: boolean; width: number; onToggle: () => void; onEdit: () => void }) {
  const { t, i18n } = useApp();
  const { c, shadow } = useTheme();
  const [left, right] = around(text, edit);
  return (
    <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, overflow: "hidden", marginBottom: 10 }}>
      <Press accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${edit.before} → ${edit.after ?? ""}, ${t("aix.page", { page: edit.page })}`} onPress={onToggle}>
        {page && boxes ? (
          <View style={{ opacity: on ? 1 : 0.45 }}>
            <PageCrop docId={docId} page={page} boxes={boxes} tone="accent" width={width} maxHeight={104} minWide={0.6} />
          </View>
        ) : (
          <Txt v="callout" lines={2} color={c.textSecondary} style={{ paddingHorizontal: 16, paddingTop: 14 }}>
            {`${left}`}
            <Txt v="callout" weight="700">
              {edit.before}
            </Txt>
            {right}
          </Txt>
        )}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingLeft: 14, paddingRight: 56, paddingVertical: 10 }}>
          <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.chosen : "transparent", borderWidth: on ? 0 : 2, borderColor: c.borderControl }}>{on ? <Icon name="check" size={17} color={c.onChosen} /> : null}</View>
          <View style={{ flex: 1, opacity: on ? 1 : 0.5 }}>
            <ChangeText before={edit.before} after={edit.after} v="callout" lines={2} />
          </View>
          {several ? (
            <Txt v="label" color={c.textTertiary} tabular>
              {t("aix.page", { page: i18n.number(edit.page) })}
            </Txt>
          ) : null}
        </View>
      </Press>
      <IconButton icon="edit" size={44} label={t("aix.co.edit")} color={c.textSecondary} onPress={onEdit} style={{ position: "absolute", right: 6, bottom: 6 }} />
    </Surface>
  );
});
