/**
 * What a tool can do better with a download: a tile among its options, and a sheet that says what it
 * is good for and how large it is. The tool works on in the meantime and gets better when it is there.
 */
import { useEffect } from "react";
import { View } from "react-native";
import { offlineModels, useOfflineModels, type ModelState, type OfflineModel } from "../../native/models.ts";
import { useApp } from "../../state/app.tsx";
import type { HueName } from "@freedomscan/ui/tokens";
import { HueTile } from "../art.tsx";
import { useColumn } from "../column.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Button, Sheet, Txt } from "../kit.tsx";
import { ProgressBar } from "../progress.tsx";
import { useTheme } from "../theme.ts";
import { ActionTile } from "./studio.tsx";

export interface Offer {
  model: OfflineModel;
  state: ModelState;
}
/** Null where the phone cannot run it. */
export const useOffer = (id: string): Offer | null => useOfflineModels().find((m) => m.model.id === id) ?? null;

export const percent = (s: ModelState): string => String(s.kind === "loading" ? Math.floor(s.share * 100) : 0);

/** Nothing once it is on the phone. */
export function OfferTile({ offer, onPress, width = 76 }: { offer: Offer | null; onPress: () => void; width?: number }) {
  const { t } = useApp();
  if (!offer || offer.state.kind === "ready") return null;
  const loading = offer.state.kind === "loading";
  return <ActionTile icon={loading ? "clock" : "download"} label={loading ? `${percent(offer.state)}%` : t(offer.model.label)} width={width} onPress={onPress} />;
}

export function OfferSheet({ offer, icon, hue = "pink", why, visible, onClose }: { offer: Offer | null; icon: IconName; hue?: HueName; /** Catalogue key: what it is good for. */ why: string; visible: boolean; onClose: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const kind = offer?.state.kind;
  useEffect(() => {
    if (visible && kind === "ready") onClose();
  }, [visible, kind]);
  if (!offer) return null;
  const { model, state } = offer;
  const size = i18n.bytes(model.bytes);
  const facts: [IconName, string][] = [
    ["storage", t("pi.model.once", { size })],
    ["checkCircle", t("pi.model.local")],
    ["lock", t("pi.model.private")],
  ];
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t(model.label)}
      closeLabel={t("common.close")}
      footer={
        state.kind === "loading" ? (
          <Button kind="secondary" title={t("common.cancel")} onPress={() => offlineModels.cancel(model.id)} />
        ) : (
          <Button kind="hero" icon="download" title={t("pi.model.get", { size })} onPress={() => void offlineModels.fetch(model.id).catch(() => undefined)} />
        )
      }
    >
      <View style={{ flexDirection: "row", gap: 14, alignItems: "flex-start" }}>
        <HueTile icon={icon} hue={hue} size={44} />
        <Txt v="body" style={{ flex: 1 }}>
          {t(why)}
        </Txt>
      </View>
      {state.kind === "loading" ? (
        <Loading share={state.share} text={t("pi.model.loading", { n: percent(state) })} more={t("pi.model.on")} />
      ) : (
        <View style={{ gap: 10, paddingVertical: 4 }}>
          {facts.map(([name, text]) => (
            <View key={name} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 24 }}>
              <Icon name={name} size={20} color={c.textSecondary} />
              <Txt v="callout" color={c.textSecondary} style={{ flex: 1, fontWeight: "400" }}>
                {text}
              </Txt>
            </View>
          ))}
          {state.kind === "absent" && state.failed ? (
            <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 24 }}>
              <Icon name="warning" size={20} color={c.danger} />
              <Txt v="callout" color={c.danger} style={{ flex: 1 }}>
                {t(`aix.model.${state.failed}`)}
              </Txt>
            </View>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}

function Loading({ share, text, more }: { share: number; text: string; more: string }) {
  const { c } = useTheme();
  const { width } = useColumn();
  return (
    <View style={{ gap: 10, paddingVertical: 4, minHeight: 92, justifyContent: "center" }}>
      <Txt v="callout" tabular>
        {text}
      </Txt>
      <ProgressBar value={share} width={width - 40} height={8} />
      <Txt v="footnote" color={c.textSecondary}>
        {more}
      </Txt>
    </View>
  );
}
