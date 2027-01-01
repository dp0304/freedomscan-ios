/**
 * Making or changing a filing rule: which papers, and where they go. On top it stands as the sentence it will be in the
 * list; below what of it is chosen, and how many of the papers that are there it fits.
 */
import { knownPeople, knownSenders, ruleAsks, ruleConditions, ruleMatches, type RuleAsks } from "@freedomscan/core";
import type { DocumentType, FilingRule } from "@freedomscan/schema";
import type { HueName } from "@freedomscan/ui/tokens";
import { useMemo, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { FolderRecord, ListedDocument } from "../../src/lib/library/types.ts";
import { amountText, asksText, pathText } from "../../src/lib/rule-words.ts";
import { subjectOf, type KeptRule } from "../../src/lib/rules.ts";
import { useCards } from "../../src/native/card-store.ts";
import { rules } from "../../src/native/rules.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { HueTile, Panel, SectionTitle } from "../../src/ui/art.tsx";
import { ask } from "../../src/ui/ask.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { useThumbUri } from "../../src/ui/doc-row.tsx";
import { TagSheet } from "../../src/ui/edit-sheets.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Canvas } from "../../src/ui/ground.tsx";
import { Icon, type IconName } from "../../src/ui/icons.tsx";
import { BottomBar, Button, IconButton, Segmented, Txt } from "../../src/ui/kit.tsx";
import { goBack, NavBar, useUnder } from "../../src/ui/nav-bar.tsx";
import { PaperThumb } from "../../src/ui/paper.tsx";
import { Press } from "../../src/ui/press.tsx";
import { AmountSheet, FolderSheet, KindsSheet, NamesSheet } from "../../src/ui/rules/ask-sheets.tsx";
import { lookAt, takeDraft } from "../../src/ui/rules/draft.ts";
import { sayKept } from "../../src/ui/rules/offer.ts";
import { RuleBody } from "../../src/ui/rules/rule-card.tsx";
import { pageInset, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";
import { useBack } from "../../src/ui/use-back.ts";

type Open = "kind" | "sender" | "words" | "amount" | "person" | "folder" | "tags";

const said = (docs: readonly ListedDocument[] | null) => (docs ?? []).map((d) => ({ type: d.type, fields: d.meta.fields }));

export default function EditRule() {
  const app = useApp();
  const { t, i18n, library } = app;
  const { c } = useTheme();
  const { side } = useColumn();
  const { under, onScroll } = useUnder();
  const cards = useCards();
  const [draft] = useState(takeDraft);
  const [asks, setAsks] = useState<RuleAsks>(() => ruleAsks(draft.rule));
  const [any, setAny] = useState(draft.rule.match === "any");
  const [folder, setFolder] = useState(draft.lost ? null : draft.folder);
  const [tags, setTags] = useState<readonly string[]>(draft.rule.action.addTags ?? []);
  const [sheet, setSheet] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (more: Partial<RuleAsks>) => setAsks((now) => ({ ...now, ...more }));
  const close = () => setSheet(null);

  const conditions = ruleConditions(asks);
  const asked = conditions.length > 0;
  const { addTags: _old, moveToFolderId: _at, ...rest } = draft.rule.action;
  const rule: FilingRule = { ...draft.rule, name: asksText(i18n, asks, any), match: any && conditions.length > 1 ? "any" : "all", conditions, action: { ...rest, ...(tags.length > 0 ? { addTags: [...tags] } : {}) } };
  const kept: KeptRule = { rule, folder, filed: 0 };
  const ready = asked && (folder !== null || tags.length > 0);
  const now = JSON.stringify([conditions, rule.match, folder, tags]);
  const [first] = useState(now);
  const changed = asked && (draft.fresh || now !== first);

  const folders = useLibraryQuery(async () => (library ? await library.repo.listFolders() : []), [library], [] as FolderRecord[]);
  const papers = useLibraryQuery(() => rules.papers([rule]), [library, asks.words.join("|")], null as (ListedDocument & { text?: string })[] | null);
  const fits = useMemo(() => (papers && asked ? papers.filter((d) => ruleMatches(subjectOf(d), rule)) : null), [papers, JSON.stringify(conditions), rule.match]);
  // Worked out when they are asked for: with thousands of papers that takes a moment.
  const wanted = sheet === "sender";
  const senders = useMemo(() => (wanted ? knownSenders(said(papers)) : []), [papers, wanted]);
  const kinds = useMemo(() => {
    const n = new Map<DocumentType, number>();
    for (const d of papers ?? []) n.set(d.type, (n.get(d.type) ?? 0) + 1);
    return n;
  }, [papers]);
  const people = useMemo(() => knownPeople(said(papers), cards.map((x) => x.displayName)), [papers, cards]);

  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      // Whoever gives a rule a new folder wants it to work again.
      const saved = await rules.save(draft.lost && folder !== null ? { ...rule, enabled: true } : rule, folder);
      goBack();
      await sayKept(i18n, saved);
    } catch (e) {
      setBusy(false);
      toastError(t, e);
    }
  };
  const leave = () =>
    ask(t("ru.leave"), undefined, [
      { text: t("uf.discard"), style: "destructive", onPress: goBack },
      ready ? { text: t("common.save"), onPress: () => void save() } : { text: t("uf.go"), style: "cancel" },
    ]);
  useBack(changed ? leave : null);
  const remove = async () => {
    try {
      const gone = await rules.remove(draft.rule.id);
      goBack();
      if (gone) toast(t("ru.deleted"), { label: t("common.undo"), onPress: () => void rules.restore(gone).catch((e: unknown) => toastError(t, e)) });
    } catch (e) {
      toastError(t, e);
    }
  };

  const amount = amountText(i18n, asks.from, asks.to);
  const names = (list: readonly string[]) => list.join(t("fi.and"));
  return (
    <Canvas>
      <NavBar title={t(draft.fresh ? "ru.new" : "ru.edit")} line={under} onBack={changed ? leave : goBack} actions={draft.fresh ? undefined : <IconButton icon="trash" label={t("ru.delete")} onPress={() => void remove()} />} />
      <ScrollView keyboardShouldPersistTaps="handled" onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 6, paddingBottom: 24, gap: 24 }}>
        <Panel style={{ overflow: "hidden" }}>
          <View style={{ padding: 16 }}>
            {asked ? (
              <RuleBody rule={{ rule, folder, ...(draft.lost && folder === null ? { lost: true as const } : {}) }} folders={folders} />
            ) : (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 13 }}>
                <HueTile icon="smartFolder" hue="amber" size={40} />
                <Txt v="callout" color={c.textSecondary} style={{ flex: 1 }}>
                  {t("ru.first")}
                </Txt>
              </View>
            )}
          </View>
          {fits ? <Fits docs={fits} onPress={fits.length > 0 ? () => lookAt(kept, "look") : undefined} /> : null}
        </Panel>

        <View>
          <SectionTitle title={t("ru.what")} />
          <Panel style={{ overflow: "hidden" }}>
            <AskRow icon="layers" hue="cobalt" label={t("ru.kind")} value={asks.kinds.map((k) => i18n.docType(k)).join(t("fi.and"))} empty={t("ru.any")} onPress={() => setSheet("kind")} onClear={() => change({ kinds: [] })} />
            <Line />
            <AskRow icon="company" hue="violet" label={t("ru.sender")} value={names(asks.senders)} empty={t("ru.any")} onPress={() => setSheet("sender")} onClear={() => change({ senders: [] })} />
            <Line />
            <AskRow icon="text" hue="sky" label={t("ru.words")} value={names(asks.words)} empty={t("ru.any")} onPress={() => setSheet("words")} onClear={() => change({ words: [] })} />
            <Line />
            <AskRow icon="money" hue="emerald" label={t("ru.amount")} value={amount} empty={t("ru.any")} onPress={() => setSheet("amount")} onClear={() => change({ from: null, to: null })} />
            {people.length > 1 || asks.people.length > 0 ? (
              <>
                <Line />
                <AskRow icon="user" hue="teal" label={t("ru.person")} value={names(asks.people)} empty={t("ru.any")} onPress={() => setSheet("person")} onClear={() => change({ people: [] })} />
              </>
            ) : null}
          </Panel>
          {conditions.length > 1 ? (
            <Segmented<"all" | "any">
              value={any ? "any" : "all"}
              onChange={(v) => setAny(v === "any")}
              options={[
                { value: "all", label: t("ru.all") },
                { value: "any", label: t("ru.one") },
              ]}
              style={{ marginTop: 12 }}
            />
          ) : null}
        </View>

        <View>
          <SectionTitle title={t("ru.where")} />
          <Panel style={{ overflow: "hidden" }}>
            <AskRow icon="folder" hue="amber" label={t("ru.folder")} value={folder === null ? "" : pathText(folder)} empty={t("ru.folder.none")} onPress={() => setSheet("folder")} />
            <Line />
            <AskRow icon="tag" hue="pink" label={t("ru.tags")} value={tags.map((x) => `#${x}`).join("  ")} empty={t("ru.tags.none")} onPress={() => setSheet("tags")} onClear={() => setTags([])} />
          </Panel>
        </View>
      </ScrollView>
      <BottomBar>
        <Button title={t("common.save")} disabled={!ready || (!draft.fresh && now === first)} loading={busy} onPress={() => void save()} />
      </BottomBar>

      <KindsSheet visible={sheet === "kind"} value={asks.kinds} counts={kinds} onChange={(k) => change({ kinds: k })} onClose={close} />
      <NamesSheet visible={sheet === "sender"} title={t("ru.sender")} placeholder={t("ru.sender.new")} helper={t("ru.sender.d")} known={senders} knownTitle={t("ru.sender.known")} value={asks.senders} onChange={(x) => change({ senders: x })} onClose={close} />
      <NamesSheet visible={sheet === "words"} title={t("ru.words")} placeholder={t("ru.words.new")} helper={t("ru.words.d")} known={[]} value={asks.words} onChange={(x) => change({ words: x })} onClose={close} />
      <NamesSheet visible={sheet === "person"} title={t("ru.person")} placeholder={t("ru.person.new")} known={people} knownTitle={t("ru.sender.known")} value={asks.people} onChange={(x) => change({ people: x })} onClose={close} />
      <AmountSheet visible={sheet === "amount"} from={asks.from} to={asks.to} onSave={(from, to) => change({ from, to })} onClose={close} />
      <FolderSheet visible={sheet === "folder"} value={folder} onChange={setFolder} onClose={close} />
      <TagSheet visible={sheet === "tags"} tags={tags} onChange={setTags} onClose={close} />
    </Canvas>
  );
}

function Line() {
  const { c } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 62 }} />;
}

/** One thing a rule asks for: what it is, small, and below what was chosen. */
function AskRow({ icon, hue, label, value, empty, onPress, onClear }: { icon: IconName; hue: HueName; label: string; value: string; empty: string; onPress: () => void; onClear?: () => void }): ReactNode {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Press accessibilityRole="button" accessibilityLabel={`${label}, ${value || empty}`} onPress={onPress} feedback="highlight" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 13, minHeight: 62, paddingLeft: 16, paddingRight: value && onClear ? 4 : 16, paddingVertical: 9 }}>
        <HueTile icon={icon} hue={hue} size={33} />
        <View style={{ flex: 1 }}>
          <Txt v="footnote" color={c.textTertiary} lines={1}>
            {label}
          </Txt>
          <Txt v="callout" weight={value ? "600" : "400"} color={value ? c.text : c.textSecondary} lines={3}>
            {value || empty}
          </Txt>
        </View>
        {value && onClear ? null : <Icon name="chevron" size={18} color={c.textTertiary} />}
      </Press>
      {value && onClear ? <IconButton icon="close" label={`${t("common.remove")}: ${label}`} color={c.textTertiary} size={40} onPress={onClear} style={{ marginRight: 8 }} /> : null}
    </View>
  );
}

/** How many of the papers it fits, with the first of them; a tap shows them all. */
function Fits({ docs, onPress }: { docs: readonly ListedDocument[]; onPress?: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const uri = useThumbUri();
  const text = t("ru.live", { count: docs.length });
  return (
    <Press ground={docs.length > 0 ? "surface" : undefined} accessibilityRole="button" accessibilityLabel={text} disabled={!onPress} onPress={onPress} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: docs.length > 0 ? c.primarySubtle : c.bgSecondary }}>
      <Txt v="subhead" weight="600" color={docs.length > 0 ? c.primaryText : c.textSecondary} style={{ flex: 1 }}>
        {text}
      </Txt>
      <View style={{ flexDirection: "row", gap: 5 }}>
        {docs.slice(0, 3).map((d) => (
          <PaperThumb key={d.id} uri={uri(d)} width={27} maxHeight={36} seed={d.id} />
        ))}
      </View>
      {onPress ? <Icon name="chevron" size={18} color={c.primaryText} /> : null}
    </Press>
  );
}
