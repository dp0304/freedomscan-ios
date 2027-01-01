/**
 * Automatic filing (自動歸檔, §8.8.5): which papers go where by themselves. Every rule is a sentence with a switch; the first
 * one that fits counts, so their order can be changed. Without any there are examples made from the user's own papers.
 */
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { FolderRecord } from "../../src/lib/library/types.ts";
import { pathText, ruleText, sampleRules } from "../../src/lib/rule-words.ts";
import { exampleRules, type Fit, type KeptRule, type Proposal } from "../../src/lib/rules.ts";
import { rules, useRules } from "../../src/native/rules.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { Panel, Scene, SectionTitle } from "../../src/ui/art.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Canvas } from "../../src/ui/ground.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { BottomBar, Button, IconButton, MenuList, Sheet, Toggle, Txt } from "../../src/ui/kit.tsx";
import { NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { Press, spokenActions } from "../../src/ui/press.tsx";
import { FolderSheet } from "../../src/ui/rules/ask-sheets.tsx";
import { editRule, lookAt, newRule } from "../../src/ui/rules/draft.ts";
import { sayKept } from "../../src/ui/rules/offer.ts";
import { RuleBody } from "../../src/ui/rules/rule-card.tsx";
import { SortList } from "../../src/ui/rules/sort-list.tsx";
import { pageInset, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

export default function Rules() {
  const { t, i18n, library } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  const { under, onScroll } = useUnder();
  const kept = useRules();
  const [menu, setMenu] = useState<string | null>(null);
  /** The rule that gets another folder. */
  const [homeless, setHomeless] = useState<KeptRule | null>(null);
  const said = kept.map((k) => JSON.stringify([k.rule, k.folder])).join();
  const folders = useLibraryQuery(async () => (library ? await library.repo.listFolders() : []), [library], [] as FolderRecord[]);
  const fits = useLibraryQuery(async () => (kept.length > 0 ? await rules.fits() : null), [library, said], null as Awaited<ReturnType<typeof rules.fits>> | null);
  const examples = useLibraryQuery(
    async () => {
      if (!library || kept.length > 0) return [];
      const at = await library.repo.listFolders();
      const own = exampleRules(await rules.papers([]), at, kept, rules.declined);
      return own.length > 0 ? own : sampleRules(i18n, at);
    },
    [library, kept.length, i18n],
    [] as Proposal[],
  );

  const act = (fn: () => Promise<unknown>) => void fn().catch((e: unknown) => toastError(t, e));
  const move = (id: string, by: number) => {
    const ids = kept.map((k) => k.rule.id);
    const at = ids.indexOf(id);
    ids.splice(at + by, 0, ...ids.splice(at, 1));
    act(() => rules.sort(ids));
  };
  const remove = (id: string) =>
    act(async () => {
      const gone = await rules.remove(id);
      if (gone) toast(t("ru.deleted"), { label: t("common.undo"), onPress: () => act(() => rules.restore(gone)) });
    });
  const open = kept.findIndex((k) => k.rule.id === menu);

  return (
    <Canvas>
      <NavBar title={t("ru.title")} line={under} />
      {kept.length === 0 ? (
        <Empty examples={examples} folders={folders} onScroll={onScroll} />
      ) : (
        <SortList
          data={kept}
          keyOf={(k) => k.rule.id}
          inset={pageInset + side}
          onScroll={onScroll}
          onOrder={(ids) => act(() => rules.sort(ids))}
          header={<View style={{ height: 6 }} />}
          footer={
            kept.length > 1 ? (
              <Txt v="footnote" color={c.textTertiary} room={16} style={{ paddingHorizontal: 4, paddingTop: 14 }}>
                {t("ru.order")}
              </Txt>
            ) : null
          }
          render={(k, i) => (
            <RuleCard
              k={k}
              folders={folders}
              fits={fits?.get(k.rule.id) ?? null}
              onMenu={() => setMenu(k.rule.id)}
              onFolder={() => setHomeless(k)}
              onTurn={(on) => act(() => rules.turn(k.rule.id, on))}
              onUp={i > 0 ? () => move(k.rule.id, -1) : undefined}
              onDown={i < kept.length - 1 ? () => move(k.rule.id, 1) : undefined}
            />
          )}
        />
      )}
      <BottomBar>
        <Button kind="hero" icon="plus" title={t("ru.new")} onPress={() => newRule()} />
      </BottomBar>
      <RuleMenu
        k={kept[open] ?? null}
        first={open === 0}
        last={open === kept.length - 1}
        onClose={() => setMenu(null)}
        onMove={(by) => move(kept[open]!.rule.id, by)}
        onDelete={() => remove(kept[open]!.rule.id)}
      />
      {/* Whoever gives a rule a new folder wants it to work again. */}
      <FolderSheet visible={homeless !== null} value={null} onChange={(path) => homeless && act(async () => sayKept(i18n, await rules.save({ ...homeless.rule, enabled: true }, path)))} onClose={() => setHomeless(null)} />
    </Canvas>
  );
}

function RuleCard({ k, folders, fits, onMenu, onFolder, onTurn, onUp, onDown }: { k: KeptRule; folders: readonly FolderRecord[]; fits: Fit | null; onMenu: () => void; onFolder: () => void; onTurn: (on: boolean) => void; onUp?: () => void; onDown?: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const what = ruleText(i18n, k.rule);
  const off = !k.rule.enabled;
  const above = off ? 0 : (fits?.above ?? 0);
  // (That it has filed nothing goes without saying where a rule above takes everything.)
  const counted = [above && !k.filed ? "" : t("ru.filed", { count: k.filed }), above ? t("ru.fits.above", { count: above }) : fits && !off ? t("ru.fits.n", { count: fits.fits }) : ""].filter(Boolean).join(" · ");
  // A folder that is gone is not where anything goes: a screen reader hears what the card shows instead of it.
  const goes = k.lost ? `${what}, ${t("ru.lost")}` : k.folder ? t("ru.s.goes", { what, where: pathText(k.folder) }) : what;
  return (
    <Panel style={{ overflow: "hidden" }}>
      <Press
        accessibilityRole="button"
        accessibilityLabel={[goes, ...(k.rule.action.addTags ?? []).map((x) => `#${x}`), counted].join(", ")}
        {...spokenActions([...(onUp ? [{ label: t("ru.up"), run: onUp }] : []), ...(onDown ? [{ label: t("ru.down"), run: onDown }] : []), { label: t("common.more"), run: onMenu }])}
        onPress={() => editRule(k)}
        feedback="highlight"
        style={{ paddingLeft: 16, paddingRight: 14, paddingTop: 13, paddingBottom: 9 }}
      >
        <RuleBody rule={k} folders={folders} dim={off} right={<Toggle label={what} value={k.rule.enabled} disabled={k.lost && !k.rule.action.addTags?.length} onChange={onTurn} />} />
      </Press>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 69 }} />
      <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: 69, paddingRight: 8, minHeight: 44, gap: 8 }}>
        <Txt v="footnote" color={c.textTertiary} tabular lines={2} style={{ flex: 1, paddingVertical: 6 }}>
          {counted}
        </Txt>
        <IconButton icon="more" label={`${t("common.more")}, ${what}`} color={c.textTertiary} size={40} onPress={onMenu} />
      </View>
      {k.lost ? <Next text={t("ru.folder.none")} onPress={onFolder} /> : fits && fits.open > 0 && !off ? <Next text={t("ru.apply.n", { count: fits.open })} onPress={() => lookAt(k, "try")} /> : null}
    </Panel>
  );
}

/** What there is to do for a rule, at the foot of its card. */
function Next({ text, onPress }: { text: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press ground="surface" accessibilityRole="button" accessibilityLabel={text} onPress={onPress} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingLeft: 69, paddingRight: 16, backgroundColor: c.primarySubtle }}>
      <Txt v="subhead" weight="600" color={c.primaryText} style={{ flex: 1, paddingVertical: 8 }}>
        {text}
      </Txt>
      <Icon name="chevron" size={18} color={c.primaryText} />
    </Press>
  );
}

function RuleMenu({ k, first, last, onClose, onMove, onDelete }: { k: KeptRule | null; first: boolean; last: boolean; onClose: () => void; onMove: (by: number) => void; onDelete: () => void }) {
  const { t, i18n } = useApp();
  // It keeps its rule while it slides away.
  const [shown, setShown] = useState(k);
  if (k && k !== shown) setShown(k);
  const then = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <Sheet visible={k !== null} onClose={onClose} title={shown ? ruleText(i18n, shown.rule) : ""} closeLabel={t("common.close")}>
      {shown ? (
        <MenuList
          items={[
            { icon: "edit", label: t("common.edit"), onPress: then(() => editRule(shown)) },
            { icon: "layers", label: t("ru.apply"), disabled: Boolean(shown.lost), onPress: then(() => lookAt(shown, "try")) },
            { icon: "moveUp", label: t("ru.up"), disabled: first, onPress: then(() => onMove(-1)) },
            { icon: "moveDown", label: t("ru.down"), disabled: last, onPress: then(() => onMove(1)) },
            { icon: "trash", label: t("ru.delete"), danger: true, onPress: then(onDelete) },
          ]}
        />
      ) : null}
    </Sheet>
  );
}

function Empty({ examples, folders, onScroll }: { examples: readonly Proposal[]; folders: readonly FolderRecord[]; onScroll: ReturnType<typeof useUnder>["onScroll"] }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView keyboardShouldPersistTaps="handled" onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 6, paddingBottom: 24 + insets.bottom, gap: 26 }}>
      <View style={{ alignItems: "center", paddingTop: 14, gap: 8 }}>
        <Scene name="packet" width={200} />
        <Txt v="title" center style={{ marginTop: 12 }}>
          {t("ru.empty")}
        </Txt>
        <Txt v="secondary" color={c.textSecondary} center style={{ maxWidth: 330 }}>
          {t("ru.empty.d")}
        </Txt>
      </View>
      {examples.length > 0 ? (
        <View>
          <SectionTitle title={t(examples.some((p) => p.papers > 0) ? "ru.examples" : "ru.e")} />
          <View style={{ gap: 12 }}>
            {examples.map((p) => (
              <ExampleCard key={p.key} p={p} folders={folders} />
            ))}
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

function ExampleCard({ p, folders }: { p: Proposal; folders: readonly FolderRecord[] }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const count = p.papers > 0 ? t("ru.example.n", { count: p.papers }) : "";
  const use = () => newRule({ rule: p.rule, folder: p.folder });
  return (
    <Panel style={{ overflow: "hidden" }}>
      <Press accessibilityRole="button" accessibilityLabel={[t("ru.s.goes", { what: ruleText(i18n, p.rule), where: pathText(p.folder) }), count].filter(Boolean).join(", ")} onPress={use} feedback="highlight" style={{ padding: 16, paddingBottom: 12, gap: 10 }}>
        <RuleBody rule={{ rule: p.rule, folder: p.folder }} folders={folders} note={p.fresh ? t("ru.folder.new") : undefined} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 53 }}>
          <Txt v="footnote" color={c.textTertiary} tabular style={{ flex: 1 }}>
            {count}
          </Txt>
          <Button kind="tonal" size="sm" title={t("ru.example.use")} accessibilityLabel={`${t("ru.example.use")}: ${ruleText(i18n, p.rule)}`} onPress={use} />
        </View>
      </Press>
    </Panel>
  );
}
