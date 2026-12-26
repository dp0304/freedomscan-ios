/** Above the looks: which pages a change is for, and what was repaired on this page by itself. */
import type { CaptureMode } from "@freedomscan/schema";
import { View } from "react-native";
import { canBend, FIX_LABEL_KEYS, flattenWish } from "../../lib/pipeline/plan.ts";
import type { SessionPage } from "../../lib/session.ts";
import { useApp } from "../../state/app.tsx";
import { DarkChip, DarkSwitch, dimText } from "../dark.tsx";
import { Icon } from "../icons.tsx";
import { Sheet, Txt } from "../kit.tsx";
import { SettingsPanel, SettingToggle } from "../setting-row.tsx";
import { useTheme } from "../theme.ts";

/** Text keys of what was put right on a page, in the order it was done. */
export const repairsOf = (page: SessionPage): string[] => [...(page.found?.fingers ? ["m.fix.fingers"] : []), ...(page.found?.corners ? ["m.fix.corners"] : []), ...(page.found?.edges ? ["m.fix.edges"] : []), ...(page.found?.bow ? ["m.fix.flat"] : []), ...(page.fixes ?? []).map((f) => FIX_LABEL_KEYS[f])];

export function LookHead({ several, all, onAll, page, onFix }: { several: boolean; all: boolean; onAll: (all: boolean) => void; page: SessionPage; onFix: () => void }) {
  const { t } = useApp();
  const done = repairsOf(page).length;
  const label = done > 0 ? t("lk.fix.on", { count: done }) : !page.autoFix ? t("lk.fix.off") : page.fixes === null ? t("lk.fix") : t("lk.fix.none");
  return (
    <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 }}>
      {several ? (
        <DarkSwitch<"one" | "all">
          value={all ? "all" : "one"}
          onChange={(v) => onAll(v === "all")}
          options={[
            { value: "all", label: t("lk.all") },
            { value: "one", label: t("lk.one") },
          ]}
        />
      ) : (
        <Txt v="subhead" color={dimText}>
          {t("lk.filters")}
        </Txt>
      )}
      <DarkChip icon="wand" label={label} selected={done > 0} menu onPress={onFix} />
    </View>
  );
}

/** What was repaired, and the switches to do without it. */
export function FixSheet({ visible, onClose, mode, page, onChange }: { visible: boolean; onClose: () => void; mode: CaptureMode; page: SessionPage; onChange: (patch: Partial<SessionPage>) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const repairs = repairsOf(page);
  const flat = flattenWish(mode, page) !== "never";
  const level = flat && page.status === "ready" && !page.found?.bow;
  return (
    <Sheet visible={visible} onClose={onClose} title={t("lk.fix.sheet")} closeLabel={t("common.close")} background={c.bg}>
      <View style={{ gap: 18, paddingBottom: 8 }}>
        <SettingsPanel>
          <SettingToggle icon="wand" hue="cobalt" label={t("lk.fix.title")} desc={t(page.filter === "original" ? "lk.fix.photo" : "lk.fix.body")} value={page.autoFix} onChange={(autoFix) => onChange({ autoFix, fixes: null })} />
          {canBend(mode) ? <SettingToggle icon="book" hue="teal" label={t("lk.flat")} desc={t(level ? "lk.flat.level" : "lk.flat.body")} value={flat} onChange={(on) => onChange({ flatten: on ? "always" : "never" })} /> : null}
        </SettingsPanel>
        {repairs.length > 0 ? (
          <View style={{ gap: 12, paddingHorizontal: 4 }}>
            <Txt v="footnote" color={c.textTertiary} weight="600">
              {t("lk.fix.did")}
            </Txt>
            {repairs.map((key) => (
              <View key={key} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Icon name="checkCircle" size={21} color={c.success} />
                <Txt v="callout">{t(key)}</Txt>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}
