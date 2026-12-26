/**
 * The papers that are there already and a filing rule: `how=look` shows those it fits, `how=try` what it would put where.
 * Every one can be left out; those somebody put there by hand are left out from the start.
 */
import { ruleMatches } from "@freedomscan/core";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { docLineText } from "../../src/lib/doc-line.ts";
import type { FolderRecord } from "../../src/lib/library/types.ts";
import { pathText, ruleText } from "../../src/lib/rule-words.ts";
import { subjectOf, type Trial } from "../../src/lib/rules.ts";
import { rules } from "../../src/native/rules.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { useColumn } from "../../src/ui/column.tsx";
import { FolderGlyph } from "../../src/ui/doc-picker.tsx";
import { DocLine, DocName, SelectDot, useThumbUri } from "../../src/ui/doc-row.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Icon } from "../../src/ui/icons.tsx";
import { BottomBar, Button, EmptyState, TextLink, Txt } from "../../src/ui/kit.tsx";
import { goBack, NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { PaperThumb } from "../../src/ui/paper.tsx";
import { Press } from "../../src/ui/press.tsx";
import { lookedAt } from "../../src/ui/rules/draft.ts";
import { cardRadius, pageInset, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

export default function TryRule() {
  const { how } = useLocalSearchParams<{ how?: "look" | "try" }>();
  return how === "look" ? <Look /> : <Try />;
}

function Look() {
  const { t, i18n, library } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  const insets = useSafeAreaInsets();
  const { under, onScroll } = useUnder();
  const [k] = useState(lookedAt);
  const docs = useLibraryQuery(async () => (k ? (await rules.papers([k.rule])).filter((d) => ruleMatches(subjectOf(d), k.rule)) : []), [library], null as Awaited<ReturnType<typeof rules.papers>> | null);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={t("ru.look")} subtitle={k ? ruleText(i18n, k.rule) : undefined} line={under} />
      <FlatList
        data={docs ?? []}
        keyExtractor={(d) => d.id}
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingHorizontal: side, paddingTop: 6, paddingBottom: insets.bottom + 24 }}
        renderItem={({ item, index }) => (
          <Row first={index === 0} last={index === (docs?.length ?? 0) - 1}>
            <DocLine doc={item} place />
          </Row>
        )}
        ListEmptyComponent={docs ? <EmptyState icon="doc" title={t("ru.look.none")} /> : undefined}
      />
    </View>
  );
}

function Try() {
  const { t, i18n, library, refresh } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  const { under, onScroll } = useUnder();
  const [k] = useState(lookedAt);
  const [busy, setBusy] = useState(false);
  const trials = useLibraryQuery(async () => (k ? await rules.trial(k) : []), [library], null as Trial[] | null);
  const folders = useLibraryQuery(async () => (library ? await library.repo.listFolders() : []), [library], [] as FolderRecord[]);
  const [ticked, setTicked] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (trials && ticked === null) setTicked(new Set(trials.filter((x) => !x.hand).map((x) => x.doc.id)));
  }, [trials]);
  // Those the app put where they are come first, those chosen by hand below a line that says so.
  const rows = useMemo(() => [...(trials ?? []).filter((x) => !x.hand), ...(trials ?? []).filter((x) => x.hand)], [trials]);
  const byHand = rows.findIndex((x) => x.hand);
  const chosen = rows.filter((x) => ticked?.has(x.doc.id));
  const turn = (id: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const go = async () => {
    if (!k || busy) return;
    setBusy(true);
    try {
      const { done, undo } = await rules.apply(k.rule.id, chosen);
      refresh();
      goBack();
      toast(t("ru.try.done", { count: done }), {
        tone: "success",
        action: { label: t("common.undo"), onPress: () => void undo().then(refresh, (e: unknown) => toastError(t, e)) },
      });
    } catch (e) {
      setBusy(false);
      refresh();
      toastError(t, e);
    }
  };
  const all = rows.length > 0 && chosen.length === rows.length;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={t("ru.try")} subtitle={k ? ruleText(i18n, k.rule) : undefined} line={under} />
      <FlatList
        data={rows}
        keyExtractor={(x) => x.doc.id}
        extraData={ticked}
        onScroll={onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingHorizontal: side, paddingTop: 2, paddingBottom: 24 }}
        ListHeaderComponent={
          rows.length > 0 && k ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: pageInset + 4, paddingBottom: 10, minHeight: 44 }}>
              {k.folder && !k.lost ? (
                <>
                  <FolderGlyph folder={folders.find((f) => f.path === k.folder) ?? { systemKey: null, name: k.folder.split("/").pop() ?? "" }} size={22} />
                  <Txt v="subhead" weight="600" lines={1} style={{ flex: 1 }}>
                    {pathText(k.folder)}
                  </Txt>
                </>
              ) : (
                <View style={{ flex: 1 }} />
              )}
              <TextLink label={t(all ? "dl.none" : "common.selectAll")} onPress={() => setTicked(new Set(all ? [] : rows.map((x) => x.doc.id)))} />
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => (
          <>
            {index === byHand ? (
              <View style={{ paddingHorizontal: pageInset + 4, paddingTop: byHand === 0 ? 4 : 24, paddingBottom: 10, gap: 2 }}>
                <Txt v="headline" header>
                  {t("ru.try.hand")}
                </Txt>
                <Txt v="footnote" color={c.textTertiary}>
                  {t("ru.try.hand.d")}
                </Txt>
              </View>
            ) : null}
            <Row first={index === 0 || index === byHand} last={index === rows.length - 1 || index === byHand - 1}>
              <TrialRow trial={item} on={ticked?.has(item.doc.id) ?? false} onPress={() => turn(item.doc.id)} />
            </Row>
          </>
        )}
        ListEmptyComponent={trials ? <EmptyState icon="checkCircle" title={t("ru.try.none")} /> : undefined}
      />
      {rows.length > 0 ? (
        <BottomBar>
          <Button title={t("ru.try.go", { count: chosen.length })} disabled={chosen.length === 0} loading={busy} onPress={() => void go()} />
        </BottomBar>
      ) : null}
    </View>
  );
}

/** Part of a white card that a long list draws row by row. */
function Row({ first, last, children }: { first: boolean; last: boolean; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ marginHorizontal: pageInset, backgroundColor: c.surface, overflow: "hidden", borderTopLeftRadius: first ? cardRadius : 0, borderTopRightRadius: first ? cardRadius : 0, borderBottomLeftRadius: last ? cardRadius : 0, borderBottomRightRadius: last ? cardRadius : 0 }}>
      {first ? null : <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 82, marginRight: 14 }} />}
      {children}
    </View>
  );
}

/** A paper, where it is now and what would happen to it. */
function TrialRow({ trial, on, onPress }: { trial: Trial; on: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const uri = useThumbUri();
  const { doc, to, tags } = trial;
  const { lead, name } = docLineText(doc, "captured_at");
  const here = pathText(doc.folderPath);
  const tagged = tags.map((x) => `#${x}`).join("  ");
  return (
    <Press accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={[doc.title, here, to ? `→ ${pathText(to)}` : "", tagged].filter(Boolean).join(", ")} onPress={onPress} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 78, paddingLeft: 14, paddingRight: 16, paddingVertical: 9 }}>
      <View style={{ width: 54, height: 62, alignItems: "center", justifyContent: "center", opacity: on ? 1 : 0.55 }}>
        <PaperThumb uri={uri(doc)} width={46} maxHeight={58} pages={doc.pages} seed={doc.id} />
      </View>
      <View style={{ flex: 1, gap: 3, opacity: on ? 1 : 0.6 }}>
        <DocName line={{ lead, name }} v="callout" weight="600" />
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 5 }}>
          <Txt v="footnote" color={c.textTertiary} lines={1} style={{ flexShrink: 1 }}>
            {here}
          </Txt>
          {to ? <Icon name="moveRight" size={13} color={c.textTertiary} /> : null}
          {to ? (
            <Txt v="footnote" color={c.textSecondary} weight="600" lines={1} style={{ flexShrink: 1 }}>
              {to.split("/").pop()}
            </Txt>
          ) : null}
          {tagged ? (
            <Txt v="footnote" color={c.textSecondary} weight="600" lines={1}>
              {tagged}
            </Txt>
          ) : null}
        </View>
      </View>
      <SelectDot on={on} />
    </Press>
  );
}
