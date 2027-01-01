/** All designs as finished pages, and above them what is still being written. */
import { templateInfo, templatesIn } from "@freedomscan/studio/compose/registry";
import { Image } from "expo-image";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { isFilled, titleOf, type PaperKind } from "../../lib/papers/form.ts";
import { pageLang } from "../../lib/pictures/lang.ts";
import { copyDraft, draftFile, dropDraft, putDraft, useDrafts, type PaperDraft } from "../../native/drafts.ts";
import { engine } from "../../native/engine/index.ts";
import { useTile } from "../../native/tiles.ts";
import { useApp } from "../../state/app.tsx";
import { Panel, SectionTitle } from "../art.tsx";
import { ask } from "../ask.tsx";
import { useColumn } from "../column.tsx";
import { Surface } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { IconButton, MenuList, Segmented, Sheet, TextLink, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { LIGHT_THEME, pageInset, radius, useTheme } from "../theme.ts";
import { ToolScreen } from "../tool.tsx";

/** Rows shown before "all". */
const FEW = 2;

export function PaperGallery({ kind, onKind, onStart, onOpen }: { kind: PaperKind; onKind: (k: PaperKind) => void; onStart: (template: string, from: PaperDraft | null) => void; onOpen: (d: PaperDraft) => void }) {
  const { t } = useApp();
  const { width } = useColumn();
  const drafts = useDrafts(kind);
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState<PaperDraft | null>(null);
  const [whose, setWhose] = useState<string | null>(null);
  const cols = Math.max(2, Math.floor((width - pageInset * 2 + 14) / 210));
  const tile = Math.floor((width - pageInset * 2 - 14 * (cols - 1)) / cols);
  const shown = all ? drafts : drafts.slice(0, FEW);
  /** A sheet has to be gone before the next screen comes. */
  const after = (fn: () => void) => {
    setMenu(null);
    setWhose(null);
    setTimeout(fn, 240);
  };
  const remove = (d: PaperDraft) =>
    ask(t("aix.cv.delete.ask"), t("aix.cv.delete.d"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.delete"), style: "destructive", onPress: () => dropDraft(d.id) },
    ]);
  return (
    <ToolScreen title={t(kind === "resume" ? "tool2.resume" : "aix.cv.tab.document")}>
      <Segmented<PaperKind>
        value={kind}
        onChange={(k) => {
          setAll(false);
          onKind(k);
        }}
        options={[
          { value: "resume", label: t("aix.cv.tab.resume") },
          { value: "document", label: t("aix.cv.tab.document") },
        ]}
      />
      {drafts.length > 0 ? (
        <View>
          <SectionTitle title={t("aix.cv.drafts")} right={drafts.length > FEW && !all ? <TextLink label={t("aix.cv.all", { count: drafts.length })} onPress={() => setAll(true)} /> : undefined} />
          <Panel style={{ paddingVertical: 4 }}>
            {shown.map((d, i) => (
              <DraftRow key={d.id} draft={d} first={i === 0} onPress={() => onOpen(d)} onMenu={() => setMenu(d)} />
            ))}
          </Panel>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 20 }}>
        {templatesIn(kind).map((x) => (
          <Design key={x.id} id={x.id} width={tile} onPress={() => (kind === "resume" && drafts.length > 0 ? setWhose(x.id) : onStart(x.id, null))} />
        ))}
      </View>

      <Sheet visible={menu !== null} onClose={() => setMenu(null)} title={menu ? nameFor(menu) || t("aix.cv.noname") : ""} closeLabel={t("common.close")}>
        {menu ? (
          <MenuList
            items={[
              { icon: "edit", label: t("aix.cv.goon"), onPress: () => after(() => onOpen(menu)) },
              { icon: "copy", label: t("aix.cv.copy"), onPress: () => (setMenu(null), putDraft(copyDraft(menu))) },
              { icon: "trash", label: t("common.delete"), danger: true, onPress: () => after(() => remove(menu)) },
            ]}
          />
        ) : null}
      </Sheet>
      <Sheet visible={whose !== null} onClose={() => setWhose(null)} title={t("aix.cv.whose")} closeLabel={t("common.close")}>
        <View style={{ paddingBottom: 4 }}>
          {drafts.slice(0, 5).map((d, i) => (
            <DraftRow key={d.id} draft={d} first={i === 0} onPress={() => after(() => whose && onStart(whose, d))} />
          ))}
          <Press accessibilityRole="button" onPress={() => after(() => whose && onStart(whose, null))} style={{ minHeight: 64, flexDirection: "row", alignItems: "center", gap: 14, overflow: "hidden" }}>
            <View style={{ width: 40, height: 54, borderRadius: radius.paper, borderWidth: 1.5, borderStyle: "dashed", borderColor: LIGHT_THEME.c.borderControl, alignItems: "center", justifyContent: "center" }}>
              <Icon name="plus" size={20} color={LIGHT_THEME.c.textTertiary} />
            </View>
            <Txt v="headline">{t("aix.cv.blank")}</Txt>
          </Press>
        </View>
      </Sheet>
    </ToolScreen>
  );
}

/** A résumé is called by its person, a letter by what it is and whose. */
export const nameFor = (d: PaperDraft): string => (d.template.startsWith("resume-") ? (isFilled(d.values.name) ? String(d.values.name).trim() : "") : titleOf(d.template, d.values, d.lang));

function DraftRow({ draft: d, first, onPress, onMenu }: { draft: PaperDraft; first: boolean; onPress: () => void; onMenu?: () => void }) {
  const { t, i18n, locale } = useApp();
  const { c } = useTheme();
  const name = nameFor(d) || t("aix.cv.noname");
  const note = [templateInfo(d.template).name[pageLang(locale)], i18n.date(d.updatedAt, "medium")].filter((x) => !name.startsWith(x)).join(" · ");
  return (
    <View style={{ flexDirection: "row", alignItems: "center", borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: c.border }}>
      <Press accessibilityRole="button" accessibilityLabel={`${name}, ${note}`} onPress={onPress} style={{ flex: 1, minHeight: 74, flexDirection: "row", alignItems: "center", gap: 14, paddingLeft: onMenu ? 14 : 0, paddingVertical: 9, overflow: "hidden" }}>
        <Surface style={{ width: 40, height: 56, borderRadius: radius.paper, overflow: "hidden", backgroundColor: "#FFFFFF", borderWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong }}>{d.thumb ? <Image source={{ uri: draftFile(d.thumb) }} contentFit="cover" contentPosition="top" style={{ flex: 1 }} /> : null}</Surface>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="headline" lines={1}>
            {name}
          </Txt>
          <Txt v="footnote" lines={1} color={c.textSecondary}>
            {note}
          </Txt>
        </View>
      </Press>
      {onMenu ? <IconButton icon="more" size={48} color={c.textSecondary} label={`${t("aix.cv.menu")}, ${name}`} onPress={onMenu} /> : null}
    </View>
  );
}

/** The design with example words, as it comes out of the printer. */
function Design({ id, width, onPress }: { id: string; width: number; onPress: () => void }) {
  const { locale } = useApp();
  const { c, shadow } = useTheme();
  const lang = pageLang(locale);
  const info = templateInfo(id);
  const uri = useTile(`paper.${id}.${lang}`, () => engine.call("compose.sample", { id, lang, width: 540 }));
  return (
    <Press accessibilityRole="button" accessibilityLabel={info.name[lang]} onPress={onPress} ripple={false} scaleOnAndroid style={{ width, gap: 8 }}>
      <Surface style={{ width, height: Math.round(width / info.aspect), borderRadius: 6, overflow: "hidden", backgroundColor: "#FFFFFF", boxShadow: shadow.sm }}>{uri ? <Image source={{ uri }} contentFit="cover" transition={160} style={{ flex: 1 }} /> : null}</Surface>
      <Txt v="subhead" lines={1} center color={c.text}>
        {info.name[lang]}
      </Txt>
    </Press>
  );
}
