/**
 * What a capture mode adds to a page, as chips above the looks: the exam's two papers and what is
 * taken off, one or two book pages, what a customs page is, and the true-size copy.
 */
import type { PaperSize } from "@freedomscan/schema";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { offersCopies, WATERMARK_PRESETS } from "../../lib/copies.ts";
import type { CustomsKind, HandwritingChoice } from "../../lib/pipeline/plan.ts";
import type { CaptureSession, CopyOptions, SessionPage } from "../../lib/session.ts";
import { useApp } from "../../state/app.tsx";
import { DarkChip, DarkSwitch } from "../dark.tsx";
import { ChoiceSheet, TextSheet } from "../edit-sheets.tsx";
import { OptionList, Sheet } from "../kit.tsx";
import { SettingsPanel, SettingToggle } from "../setting-row.tsx";
import { useTheme } from "../theme.ts";
import type { LookNote } from "./look-pager.tsx";

type T = (key: string, params?: Record<string, string | number>) => string;

/** What the mode step found on this page, in one line; null when there is nothing to tell. */
export function modeNote(session: CaptureSession, page: SessionPage, t: T): LookNote | null {
  const f = page.found;
  if (!f || page.status !== "ready") return null;
  if (session.mode === "customs" || session.mode === "passport") {
    if (f.mrz) {
      const did = [t(f.mrz.format === "TD3" ? "m.customs.mrz" : "m.customs.mrzCard"), ...(f.mrz.rotation ? [t("m.customs.turned")] : []), ...(f.mrz.quad || f.mrz.crop ? [t("m.customs.cropped")] : [])];
      return { text: did.join(" · "), icon: "checkCircle", tone: "success" };
    }
    if (f.carbon) return { text: t("m.customs.carbon"), icon: "checkCircle", tone: "success" };
    if (session.mode === "passport") return { text: t("m.customs.noMrz"), icon: "info" };
  }
  return null;
}

export const hasModeChips = (session: CaptureSession): boolean => session.mode === "exam_paper" || session.mode === "book" || offersCopies(session.mode);

export function ModeChips({
  session,
  page,
  onHandwriting,
  onMore,
  onExamView,
  onBrush,
  onBookSplit,
  onCustomsKind,
  onCopies,
}: {
  session: CaptureSession;
  page: SessionPage;
  onHandwriting: (v: HandwritingChoice) => void;
  onMore: (v: boolean) => void;
  onExamView: (v: "original" | "blank") => void;
  onBrush: () => void;
  onBookSplit: (v: boolean) => void;
  onCustomsKind: (kind: CustomsKind) => void;
  onCopies: (patch: Partial<CopyOptions>) => void;
}) {
  const { t } = useApp();
  const { c } = useTheme();
  const [sheet, setSheet] = useState<null | "erase" | "kind">(null);
  const { mode, options: o } = session;
  const blank = o.handwriting !== "keep" && Boolean(page.blankUri);
  // With the network "all" means black pen too.
  const byNetwork = session.pages.some((p) => p.found?.network);
  return (
    <>
      <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, height: 42, alignItems: "center" }}>
        {mode === "exam_paper" ? (
          <>
            {blank ? (
              <DarkSwitch<"original" | "blank">
                value={o.examView}
                onChange={onExamView}
                options={[
                  { value: "blank", label: t("exam.blank") },
                  { value: "original", label: t("exam.original") },
                ]}
              />
            ) : null}
            <DarkChip icon="eraser" menu label={t("mc.erase", { what: t(`mc.erase.${o.handwriting === "answers_only" ? "answers" : o.handwriting}`) })} onPress={() => setSheet("erase")} />
            {blank ? <DarkChip icon="brush" label={t("mc.touch")} selected={page.strokes.length > 0} onPress={onBrush} /> : null}
          </>
        ) : null}
        {mode === "book" ? <DarkChip icon="split" label={t("mc.split")} selected={o.bookSplit} onPress={() => onBookSplit(!o.bookSplit)} /> : null}
        {mode === "customs" ? <DarkChip icon="customs" menu label={t("mc.kind", { kind: t(`m.customs.kind.${page.customsKind}`) })} selected={page.customsKind !== "auto"} onPress={() => setSheet("kind")} /> : null}
        {offersCopies(mode) ? (
          <DarkChip icon="copy" label={t(o.copies.paper === "Letter" ? "mc.copy.letter" : "mc.copy")} selected={o.copies.enabled} onPress={() => onCopies({ enabled: !o.copies.enabled })} />
        ) : null}
      </ScrollView>
      <Sheet visible={sheet === "erase"} onClose={() => setSheet(null)} title={t("mc.erase.title")} closeLabel={t("common.close")} background={c.bg}>
        <View style={{ gap: 14, paddingBottom: 8 }}>
          <SettingsPanel {...(byNetwork && o.handwriting !== "keep" ? { footer: t("m.exam.versions") } : {})}>
            <OptionList<HandwritingChoice>
              value={o.handwriting}
              onChange={(v) => {
                setSheet(null);
                if (v !== o.handwriting) onHandwriting(v);
              }}
              options={[
                { value: "all", label: t("m.exam.all"), desc: t(byNetwork ? "m.exam.allInks" : "m.exam.allDesc") },
                { value: "answers_only", label: t("m.exam.answers"), desc: t("m.exam.answersDesc") },
                { value: "keep", label: t("m.exam.keep") },
              ]}
            />
          </SettingsPanel>
          {o.handwriting !== "keep" && !byNetwork ? (
            <SettingsPanel footer={t("m.exam.versions")}>
              <SettingToggle
                icon="eraser"
                hue="pink"
                label={t("m.exam.blackInk")}
                desc={t("m.exam.blackInkDesc")}
                value={o.examMore}
                onChange={(v) => {
                  setSheet(null);
                  onMore(v);
                }}
              />
            </SettingsPanel>
          ) : null}
        </View>
      </Sheet>
      <ChoiceSheet<CustomsKind>
        visible={sheet === "kind"}
        title={t("m.customs.kind")}
        options={(["auto", "mrz", "carbon", "document"] as const).map((k) => ({ value: k, label: t(`m.customs.kind.${k}`) }))}
        value={page.customsKind}
        onPick={onCustomsKind}
        onClose={() => setSheet(null)}
      />
    </>
  );
}

/** While the true-size copy is in view: its paper and the words across it. */
export function CopyChips({ options, onCopies }: { options: CopyOptions; onCopies: (patch: Partial<CopyOptions>) => void }) {
  const { t } = useApp();
  const [typing, setTyping] = useState(false);
  const preset = WATERMARK_PRESETS.find((k) => t(k) === options.watermark);
  const own = options.watermark.trim() !== "" && !preset;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ height: 44, flexDirection: "row", alignItems: "center", paddingHorizontal: 16 }}>
        <DarkSwitch<PaperSize>
          value={options.paper === "Letter" ? "Letter" : "A4"}
          onChange={(paper) => onCopies({ paper })}
          options={[
            { value: "A4", label: "A4" },
            { value: "Letter", label: "Letter" },
          ]}
        />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, height: 42, alignItems: "center" }}>
        <DarkChip icon="watermark" label={own ? options.watermark : t("mc.watermark.own")} selected={own} onPress={() => setTyping(true)} />
        <DarkChip label={t("m.copies.wm.none")} selected={options.watermark.trim() === ""} onPress={() => onCopies({ watermark: "" })} />
        {WATERMARK_PRESETS.map((k) => (
          <DarkChip key={k} label={t(k)} selected={preset === k} onPress={() => onCopies({ watermark: t(k) })} />
        ))}
      </ScrollView>
      <TextSheet
        visible={typing}
        title={t("mc.watermark")}
        initial={options.watermark}
        placeholder={t("m.copies.watermarkPlaceholder")}
        allowEmpty
        saveLabel={t("common.done")}
        onSave={(watermark) => onCopies({ watermark })}
        onClose={() => setTyping(false)}
      />
    </View>
  );
}
