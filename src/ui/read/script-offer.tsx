/**
 * A page in a script the app can't read yet: says which one, in one line, and gets the reader for it with one tap.
 * When it has arrived the pages that waited for it are read by themselves (`src/native/script-models.ts`).
 */
import { isScriptId, SCRIPT_IDS, scriptOf, type ScriptId } from "@freedomscan/ocr/scripts";
import { hue, type HueName } from "@freedomscan/ui/tokens";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { docs } from "../../native/docs.ts";
import { offlineModels, useOfflineModels, type ModelFault } from "../../native/models.ts";
import { packOf } from "../../native/script-models.ts";
import { useApp } from "../../state/app.tsx";
import { useLibraryQuery } from "../../state/hooks.ts";
import { usePref } from "../../state/prefs.ts";
import { useHue } from "../art.tsx";
import { Surface, Text } from "../ground.tsx";
import { Button, IconButton, OptionList, Sheet, Txt } from "../kit.tsx";
import { ScanCorners } from "../paper.tsx";
import { ProgressBar } from "../progress.tsx";
import { isCjkText, onHue, radius, useTheme } from "../theme.ts";

const LOOK: Record<ScriptId, { letter: string; hue: HueName }> = {
  kore: { letter: "한", hue: "violet" },
  cyrl: { letter: "Я", hue: "cobalt" },
  thai: { letter: "ก", hue: "coral" },
  arab: { letter: "ع", hue: "emerald" },
  grek: { letter: "Ω", hue: "sky" },
  deva: { letter: "अ", hue: "amber" },
};

export interface ScriptOffer {
  id: ScriptId;
  /** "13.4 MB" */
  size: string;
  /** Null: nothing is being downloaded. */
  share: number | null;
  /** Why the last try didn't work. */
  failed?: ModelFault;
  /** The reader has arrived and the page is about to be read. */
  here: boolean;
  get: () => void;
  stop: () => void;
}

/** `wants`: what the page asks for (`PageOcr.layout.wants`). Null: nothing to offer. */
export function useScriptOffer(wants: ScriptId | undefined, docId?: string): ScriptOffer | null {
  const { i18n } = useApp();
  const mine = useOfflineModels().find(({ model }) => wants !== undefined && model.id === packOf(wants));
  const job = mine?.state.kind === "ready" && docId ? `${docId} ${wants}` : null;
  const [tried, setTried] = useState<string | null>(null);
  useEffect(() => {
    if (!job || !wants) return;
    let alive = true;
    // This document first, whatever else waits for the same reader.
    void docs
      .readFor(wants, docId)
      .catch(() => undefined)
      .then(() => alive && setTried(job));
    return () => {
      alive = false;
    };
  }, [job]);
  if (!wants || !mine) return null;
  const { model, state } = mine;
  const here = state.kind === "ready";
  // Read again and it still asks: that is all there is to say about this page.
  if (here && (!job || tried === job)) return null;
  return {
    id: wants,
    size: i18n.bytes(model.bytes),
    share: state.kind === "loading" ? state.share : null,
    ...(state.kind === "absent" && state.failed ? { failed: state.failed } : {}),
    here,
    // The list of models remembers what went wrong.
    get: () => void offlineModels.fetch(model.id).catch(() => undefined),
    stop: () => offlineModels.cancel(model.id),
  };
}

/** A letter of the script on the tile of a tool. */
function LetterTile({ id, size }: { id: ScriptId; size: number }) {
  const { letter, hue: name } = LOOK[id];
  const h = hue[name];
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.29), alignItems: "center", justifyContent: "center", backgroundColor: h.main, backgroundImage: `linear-gradient(160deg, ${h.main} 0%, ${h.deep} 130%)` }}
    >
      <Text allowFontScaling={false} style={{ fontSize: size * 0.52, lineHeight: size * 0.8, fontWeight: "600", color: onHue, includeFontPadding: false, textAlignVertical: "center" }}>
        {letter}
      </Text>
    </View>
  );
}

/** The page as the app sees it: a letter it doesn't know between the corners of the camera. */
function ScriptArt({ id }: { id: ScriptId }) {
  const { c, shadow } = useTheme();
  const { letter, hue: name } = LOOK[id];
  const h = hue[name];
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: 104, height: 104, alignItems: "center", justifyContent: "center" }}>
      <Surface style={{ width: 64, height: 84, borderRadius: radius.paper, backgroundColor: c.paper, boxShadow: shadow.paper, alignItems: "center" }}>
        <Text allowFontScaling={false} style={{ marginTop: 5, fontSize: 32, lineHeight: 44, fontWeight: "700", color: h.main, includeFontPadding: false, textAlignVertical: "center" }}>
          {letter}
        </Text>
        <View style={{ gap: 5, width: 42, marginTop: 4 }}>
          {[1, 0.86, 0.6].map((w) => (
            <View key={w} style={{ width: `${w * 100}%`, height: 3, borderRadius: 1.5, backgroundColor: h.soft, opacity: 0.6 }} />
          ))}
        </View>
        <ScanCorners width={64} height={84} arm={15} thickness={3} inset={-9} />
      </Surface>
    </View>
  );
}

function Failed({ offer }: { offer: ScriptOffer }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <View accessibilityLiveRegion="polite">
      <Txt v="footnote" color={c.danger}>
        {t(`aix.model.${offer.failed!}`)}
      </Txt>
    </View>
  );
}

/** In the place of the text: nothing on the page could be read. */
export function ScriptCard({ offer }: { offer: ScriptOffer }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  return (
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 12, paddingHorizontal: 8 }}>
      <ScriptArt id={offer.id} />
      <Txt v="headline" center style={{ marginTop: 6, maxWidth: 320 }}>
        {t(`rd.want.${offer.id}`)}
      </Txt>
      {offer.share !== null ? (
        <View accessibilityLiveRegion="polite" style={{ alignSelf: "stretch", alignItems: "center", gap: 12, paddingTop: 6 }}>
          <View style={{ width: "100%", maxWidth: 280 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
            <ProgressBar value={offer.share} width={width} height={8} />
          </View>
          <Txt v="secondary" color={c.textSecondary} tabular>
            {t("rd.want.loading", { percent: `${Math.floor(offer.share * 100)}%` })}
          </Txt>
          <Button kind="text" size="sm" title={t("aix.stop")} onPress={offer.stop} />
        </View>
      ) : (
        <>
          <Txt v="secondary" color={c.textSecondary} center style={{ maxWidth: 300 }}>
            {t("rd.want.how")}
          </Txt>
          {offer.failed ? <Failed offer={offer} /> : null}
          <Button icon="download" title={t("pi.model.get", { size: offer.size })} onPress={offer.get} style={{ marginTop: 8, minWidth: 200 }} />
        </>
      )}
    </View>
  );
}

/** One line: above text that could be read in part, and in tools that need text. `title`: something else than "This page looks Korean". */
export function ScriptLine({ offer, title, text, onClose }: { offer: ScriptOffer; title?: string; text?: string; onClose?: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const h = useHue(LOOK[offer.id].hue);
  const [width, setWidth] = useState(0);
  const loading = offer.share !== null;
  const far = t("rd.want.loading", { percent: `${Math.floor((offer.share ?? 0) * 100)}%` });
  return (
    <Surface style={{ borderRadius: radius.lg, backgroundColor: h.tint, backgroundImage: h.css, paddingVertical: 10, paddingLeft: 12, paddingRight: onClose ? 2 : 12, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60 }}>
      <LetterTile id={offer.id} size={36} />
      <View style={{ flex: 1, gap: loading ? 7 : 2 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <Txt v="subhead" weight="600" color={c.text} tabular={loading}>
          {loading ? far : (title ?? t(`rd.want.${offer.id}`))}
        </Txt>
        {loading ? (
          <ProgressBar value={offer.share} width={width} />
        ) : offer.failed ? (
          <Failed offer={offer} />
        ) : (
          <Txt v="footnote" color={c.textSecondary} style={{ lineHeight: isCjkText() ? 19 : 18 }}>
            {text ?? t("rd.want.get", { size: offer.size })}
          </Txt>
        )}
      </View>
      {loading ? <Button kind="text" size="sm" title={t("aix.stop")} onPress={offer.stop} /> : <Button size="sm" title={t("aix.model.get")} onPress={offer.get} />}
      {onClose ? <IconButton icon="close" label={t("common.close")} size={36} color={c.textTertiary} onPress={onClose} /> : null}
    </Surface>
  );
}

/** The app is used in a language it can't read yet: its reader is offered with the first scan (`read`), before anybody misses it. */
export function OwnScript({ read }: { read: boolean }) {
  const { t, locale } = useApp();
  const [closed, setClosed] = usePref<boolean>("read.own.closed", false, (v): v is boolean => typeof v === "boolean");
  const offer = useScriptOffer(read && !closed ? (scriptOf(locale) ?? undefined) : undefined);
  return offer ? <ScriptLine offer={offer} title={t(`rd.pack.${offer.id}.d`)} text={t("pi.model.once", { size: offer.size })} onClose={() => setClosed(true)} /> : null;
}

/** Below what a search found: documents it could not look into. */
export function UnsearchedScripts() {
  const { t, library } = useApp();
  const waiting = useLibraryQuery(() => docs.unknownScripts(), [library], {} as Record<string, number>);
  const [id, count = 0] = Object.entries(waiting).filter((e): e is [ScriptId, number] => isScriptId(e[0])).sort((a, b) => b[1] - a[1])[0] ?? [];
  const offer = useScriptOffer(id);
  return offer ? <ScriptLine offer={offer} title={t("rd.want.search", { count, name: t(`rd.pack.${offer.id}`) })} /> : null;
}

/** Somebody says what a page is written in, because it was read wrongly. */
export function ScriptSheet({ visible, onPick, onClose }: { visible: boolean; onPick: (script: ScriptId | "base" | undefined) => void; onClose: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const models = useOfflineModels();
  const get = (id: ScriptId): string | undefined => {
    const m = models.find(({ model }) => model.id === packOf(id));
    return m && m.state.kind !== "ready" ? t("pi.model.get", { size: i18n.bytes(m.model.bytes) }) : undefined;
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("rd.script")} closeLabel={t("common.close")}>
      <Txt v="secondary" color={c.textSecondary}>
        {t("rd.script.d")}
      </Txt>
      <OptionList<ScriptId | "base" | "auto">
        value={null}
        onChange={(v) => {
          onClose();
          onPick(v === "auto" ? undefined : v);
        }}
        options={[{ value: "auto", label: t("rd.script.auto") }, { value: "base", label: t("rd.script.base") }, ...SCRIPT_IDS.filter((id) => models.some(({ model }) => model.id === packOf(id))).map((id) => ({ value: id, label: t(`rd.pack.${id}`), desc: get(id) }))]}
      />
    </Sheet>
  );
}
