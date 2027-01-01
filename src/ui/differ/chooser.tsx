/** Which two papers: the ones that are chosen on top, below them every way to the other one, the likely ones first. */
import type { IconArt } from "@freedomscan/ui/art/native";
import { useMemo } from "react";
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { namesakes, paperKey, type PaperRef } from "../../lib/differ.ts";
import { atStart } from "../../lib/i18n/index.ts";
import type { ListedDocument } from "../../lib/library/types.ts";
import type { Paper } from "../../native/differ.ts";
import { docs, type DocVersion } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import { useLibraryQuery } from "../../state/hooks.ts";
import { ArtIcon, Panel, SectionTitle } from "../art.tsx";
import { useColumn } from "../column.tsx";
import { DocPicker } from "../doc-picker.tsx";
import { DocLine } from "../doc-row.tsx";
import { Surface } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { IconButton, Txt } from "../kit.tsx";
import { PaperThumb, Well } from "../paper.tsx";
import { Press } from "../press.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { Cover, useWhen } from "./parts.tsx";

export type From = "camera" | "photos" | "files";
const FROM: readonly { id: From; art: IconArt }[] = [
  { id: "camera", art: "scan" },
  { id: "photos", art: "import_images" },
  { id: "files", art: "import_files" },
];
const WELL = 136;

export interface Slot {
  ref: PaperRef | null;
  /** Undefined: still opening. */
  paper: Paper | null | undefined;
}

export function Chooser({ slots, onTake, onPick, onFrom, onScroll }: { slots: readonly [Slot, Slot]; onTake: (slot: 0 | 1) => void; onPick: (ref: PaperRef) => void; onFrom: (from: From) => void; onScroll?: React.ComponentProps<typeof DocPicker>["onScroll"] }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { fontScale } = useWindowDimensions();
  const mine = slots.find((s) => s.ref);
  const doc = mine?.paper?.doc;
  const next = slots[0].ref ? 1 : 0;
  const stacked = fontScale > 1.15;
  return (
    <DocPicker
      exclude={mine?.ref?.id}
      onPick={(d) => onPick({ id: d.id })}
      onScroll={onScroll}
      header={
        <View style={{ gap: 24 }}>
          <View>
            <View style={{ flexDirection: "row", gap: 12 }}>
              {slots.map((s, i) => (
                <PaperSlot key={i} slot={s} label={t(i === 0 ? "df.first" : "df.second")} next={i === next} onTake={() => onTake(i as 0 | 1)} />
              ))}
            </View>
            <Between />
          </View>
          <View style={{ gap: 12 }}>
            {mine ? (
              <Txt v="headline" header style={{ paddingHorizontal: 2 }}>
                {t("df.with")}
              </Txt>
            ) : (
              <Txt v="secondary" color={c.textSecondary} style={{ paddingHorizontal: 2 }}>
                {t("df.lead")}
              </Txt>
            )}
            <View style={{ flexDirection: "row", gap: 10 }}>
              {FROM.map((f) => (
                <FromTile key={f.id} art={f.art} label={t(`df.${f.id}`)} stacked={stacked} onPress={() => onFrom(f.id)} />
              ))}
            </View>
          </View>
          {doc && mine?.ref ? <Earlier doc={doc} chosen={mine.ref} onPick={onPick} /> : null}
          {doc ? <Namesakes doc={doc} onPick={onPick} /> : null}
          <Txt v="headline" header style={{ paddingHorizontal: 2, marginBottom: -4 }}>
            {t("df.saved")}
          </Txt>
        </View>
      }
    />
  );
}

/** Sits on both papers. */
function Between() {
  const { c, shadow } = useTheme();
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 8 + WELL / 2 - 20, alignItems: "center" }}>
      <Surface style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.elevated, boxShadow: shadow.md, alignItems: "center", justifyContent: "center" }}>
        <Icon name="compare" size={22} color={c.primary} />
      </Surface>
    </View>
  );
}

function PaperSlot({ slot: { ref, paper }, label, next, onTake }: { slot: Slot; label: string; /** The one that is chosen now. */ next: boolean; onTake: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const when = useWhen();
  if (!ref)
    return (
      <Surface on={next ? "surface" : undefined}
        accessible
        accessibilityLabel={label}
        style={{ flex: 1, minHeight: WELL + 74, borderRadius: radius.card, borderWidth: 1.5, borderStyle: "dashed", borderColor: next ? c.primary : c.borderControl, backgroundColor: next ? c.primarySubtle : undefined, alignItems: "center", justifyContent: "center", gap: 10, padding: 12 }}
      >
        <Surface on={next ? "surface" : undefined} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: next ? c.surface : c.bgSecondary, alignItems: "center", justifyContent: "center" }}>
          <Icon name="plus" size={24} color={next ? c.primary : c.textTertiary} />
        </Surface>
        <Txt v="subhead" weight="600" center color={next ? c.primaryText : c.textTertiary}>
          {label}
        </Txt>
      </Surface>
    );
  return (
    <Surface style={{ flex: 1, minHeight: WELL + 74, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 8, gap: 8 }}>
      <Well height={WELL}>{paper ? <Cover paper={paper} width={100} maxHeight={WELL - 22} /> : null}</Well>
      <View style={{ paddingHorizontal: 4, gap: 1 }}>
        <Txt v="subhead" weight="600" lines={2}>
          {paper?.doc.title ?? (paper === null ? t(ref.version === undefined ? "df.lost" : "df.gone") : " ")}
        </Txt>
        {paper ? (
          <Txt v="footnote" color={c.textTertiary} lines={1} tabular>
            {when(paper, false)}
          </Txt>
        ) : null}
      </View>
      <IconButton icon="close" label={t("df.off", { title: paper?.doc.title ?? label })} size={32} tone="surface" color={c.textSecondary} onPress={onTake} style={{ position: "absolute", right: 14, top: 14 }} />
    </Surface>
  );
}

function FromTile({ art, label, stacked, onPress }: { art: IconArt; label: string; stacked: boolean; onPress: () => void }) {
  const { c, shadow } = useTheme();
  return (
    <Press ground="surface"
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ flex: 1, flexDirection: stacked ? "column" : "row", alignItems: "center", justifyContent: "center", gap: stacked ? 4 : 8, minHeight: 60, paddingHorizontal: 8, paddingVertical: 10, borderRadius: radius.lg, backgroundColor: c.surface, boxShadow: shadow.sm, overflow: "hidden" }}
    >
      <ArtIcon name={art} size={32} />
      <Txt v="subhead" weight="600" lines={1} center={stacked} style={{ flexShrink: 1 }}>
        {label}
      </Txt>
    </Press>
  );
}

/** What this document looked like before, and looks like now when an older version is chosen. */
function Earlier({ doc, chosen, onPick }: { doc: Paper["doc"]; chosen: PaperRef; onPick: (ref: PaperRef) => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  const versions = useLibraryQuery(() => docs.versions(doc.id), [doc.id, doc.versionNumber], [] as DocVersion[]);
  const refOf = (v: DocVersion): PaperRef => (v.current ? { id: doc.id } : { id: doc.id, version: v.number });
  const list = versions.filter((v) => paperKey(refOf(v)) !== paperKey(chosen));
  if (list.length === 0) return null;
  return (
    <View>
      <SectionTitle title={t("df.earlier")} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -(pageInset + side), flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: pageInset + side, gap: 10, paddingBottom: 4 }}>
        {list.map((v) => {
          const name = v.current ? t("df.now") : t("di.version", { number: v.number });
          return (
            <Press key={v.number} accessibilityRole="button" accessibilityLabel={`${name}, ${i18n.moment(v.createdAt)}`} onPress={() => onPick(refOf(v))} style={{ width: 116, borderRadius: radius.lg, overflow: "hidden", gap: 6 }}>
              <Well height={104}>
                <PaperThumb uri={v.thumb ? docs.uri(v.thumb) : null} width={76} maxHeight={84} pages={v.pages} seed={`${doc.id}-${v.number}`} showCount countLabel={String(v.pages)} />
              </Well>
              <View style={{ paddingHorizontal: 2, paddingBottom: 2 }}>
                <Txt v="footnote" weight="600" lines={1}>
                  {name}
                </Txt>
                <Txt v="label" color={c.textTertiary} lines={1} tabular style={{ fontWeight: "400" }}>
                  {atStart(i18n.moment(v.createdAt))}
                </Txt>
              </View>
            </Press>
          );
        })}
      </ScrollView>
    </View>
  );
}

function Namesakes({ doc, onPick }: { doc: Paper["doc"]; onPick: (ref: PaperRef) => void }) {
  const { t, library } = useApp();
  const { c } = useTheme();
  const all = useLibraryQuery(async () => (library ? await library.repo.listDocuments({ sort: "captured_at" }) : []), [library], [] as ListedDocument[]);
  const list = useMemo(() => namesakes(doc, all), [doc.id, doc.title, all]);
  if (list.length === 0) return null;
  return (
    <View>
      <SectionTitle title={t("df.likely")} />
      <Panel style={{ overflow: "hidden" }}>
        {list.map((d, i) => (
          <View key={d.id}>
            {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 82, marginRight: 14 }} /> : null}
            <DocLine doc={d} onPress={() => onPick({ id: d.id })} trailing={<Icon name="chevron" size={20} color={c.textTertiary} style={{ marginRight: 8 }} />} />
          </View>
        ))}
      </Panel>
    </View>
  );
}
