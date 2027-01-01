/** After words were changed on the pages: every place as it looks now, and the way back. */
import { router } from "expo-router";
import { ScrollView, View } from "react-native";
import { useApp } from "../../state/app.tsx";
import type { OpenDocument } from "../../state/docs.ts";
import { useColumn } from "../column.tsx";
import { copyWords } from "../copy.ts";
import { Surface } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { BottomBar, Button, Txt } from "../kit.tsx";
import { PageCrop } from "../page-crop.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { ChangeText } from "./change.tsx";
import type { Writing } from "./writing.ts";

const SHOWN = 24;

export function Applied({ open: { doc, state }, writing, text }: { open: OpenDocument; writing: Writing; /** The whole corrected text, for what could not go on the page. */ text: () => string }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const { width, side } = useColumn();
  const r = writing.result;
  if (!r) return null;
  const card = { borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm };
  const inner = width - 2 * pageInset;
  const copy = () => copyWords(text(), t("aix.hand.copied"));
  return (
    <>
      <ScrollView contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: 28, gap: 14 }}>
        {r.done.length > 0 ? (
          <View style={{ alignItems: "center", gap: 6, paddingVertical: 14 }}>
            <Surface style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.successBg, alignItems: "center", justifyContent: "center", marginBottom: 4 }}>
              <Icon name="check" size={30} color={c.success} />
            </Surface>
            <Txt v="title" center header>
              {t("aix.wd.done", { count: r.done.length })}
            </Txt>
            <Txt v="footnote" color={c.textSecondary} center>
              {t("aix.wd.done.d")}
            </Txt>
          </View>
        ) : null}
        {r.skipped.length > 0 ? (
          <View style={[card, { padding: 16, gap: 12 }]}>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Icon name="info" size={22} color={c.warning} />
              <View style={{ flex: 1, gap: 3 }}>
                <Txt v="subhead" weight="600">
                  {t("aix.wd.skipped", { count: r.skipped.length })}
                </Txt>
                <Txt v="footnote" color={c.textSecondary}>
                  {t("aix.wd.skipped.d")}
                </Txt>
              </View>
            </View>
            {r.skipped.slice(0, 4).map((e) => (
              <ChangeText key={e.id} before={e.before} after={e.after} v="callout" lines={2} />
            ))}
            <Button size="sm" kind="tonal" icon="copy" title={t("aix.wd.copy")} onPress={() => void copy()} />
          </View>
        ) : null}
        {r.done.slice(0, SHOWN).map(({ edit, key, boxes }) => {
          const page = state.pages.find((p) => p.key === key);
          return page ? (
            <View key={edit.id} style={[card, { overflow: "hidden" }]}>
              <PageCrop docId={doc.id} page={page} boxes={boxes} tone="good" width={inner} maxHeight={112} minWide={0.55} label={edit.after ?? ""} />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 11 }}>
                <View style={{ flex: 1 }}>
                  <ChangeText before={edit.before} after={edit.after} v="callout" lines={2} />
                </View>
                <Txt v="label" color={c.textTertiary} tabular>
                  {t("aix.page", { page: edit.page })}
                </Txt>
              </View>
            </View>
          ) : null;
        })}
        {r.done.length > SHOWN ? (
          <Txt v="footnote" color={c.textSecondary} center>
            {t("aix.wd.more", { count: r.done.length - SHOWN })}
          </Txt>
        ) : null}
      </ScrollView>
      <BottomBar>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button kind="secondary" icon={r.done.length > 0 ? "undo" : "left"} title={t(r.done.length > 0 ? "aix.wd.undo" : "common.back")} onPress={() => void writing.undo()} style={{ flex: 1 }} />
          <Button title={t("aix.wd.open")} onPress={() => router.dismissTo(`/document/${doc.id}` as never)} style={{ flex: 1.4 }} />
        </View>
      </BottomBar>
    </>
  );
}
