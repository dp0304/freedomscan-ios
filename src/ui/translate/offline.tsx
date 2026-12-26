/** The phone could translate this by itself: what has to be downloaded for it, once, and how far that is. */
import { useState } from "react";
import { View } from "react-native";
import { offlineModels, useOfflineModels, type ModelFault } from "../../native/models.ts";
import { useApp } from "../../state/app.tsx";
import { Button, Txt } from "../kit.tsx";
import { ProgressBar } from "../progress.tsx";
import { Bar } from "../read/bars.tsx";
import { useTheme } from "../theme.ts";

export interface Offer {
  /** What is still to come: "34 MB". */
  size: string;
  /** Null: nothing is being downloaded. */
  share: number | null;
  /** Why the last try didn't work. */
  failed?: ModelFault;
  get: () => void;
  stop: () => void;
}

/** `ids`: the models a pair of languages takes. Null: there is nothing to download. */
export function useOffer(ids: readonly string[]): Offer | null {
  const { i18n } = useApp();
  const mine = useOfflineModels().filter(({ model }) => ids.includes(model.id));
  if (mine.length === 0) return null;
  const all = mine.reduce((n, { model }) => n + model.bytes, 0);
  const left = mine.reduce((n, { model, state }) => n + (state.kind === "ready" ? 0 : model.bytes), 0);
  const here = mine.reduce((n, { model, state }) => n + model.bytes * (state.kind === "ready" ? 1 : state.kind === "loading" ? state.share : 0), 0);
  const failed = mine.map(({ state }) => (state.kind === "absent" ? state.failed : undefined)).find((f) => f !== undefined);
  return {
    size: i18n.bytes(left),
    share: mine.some(({ state }) => state.kind === "loading") ? here / all : null,
    ...(failed ? { failed } : {}),
    // The list of models remembers what went wrong.
    get: () => ids.forEach((id) => void offlineModels.fetch(id).catch(() => undefined)),
    stop: () => ids.forEach((id) => offlineModels.cancel(id)),
  };
}

export function OfferBar({ offer }: { offer: Offer & { share: number } }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  return (
    <Bar>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 12 }}>
        <View style={{ flex: 1, gap: 8 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
          <Txt v="callout" color={c.textSecondary}>
            {t("tl.off.loading", { percent: `${Math.round(offer.share * 100)}%` })}
          </Txt>
          <ProgressBar value={offer.share} width={width} />
        </View>
        <Button kind="text" size="sm" title={t("aix.stop")} onPress={offer.stop} />
      </View>
    </Bar>
  );
}
