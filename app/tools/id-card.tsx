/** Copies of IDs (證件複印件): one that is stored already, or a new one from the camera or the album. */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import type { ListedDocument } from "../../src/lib/library/types.ts";
import { cardKinds, isDrawn, kindOfType, modeOfKind, type CardKindId } from "../../src/lib/pictures/card-kinds.ts";
import { docs } from "../../src/native/docs.ts";
import { pickImages } from "../../src/native/platform.ts";
import { scanPhotos, startFresh, useCameraPages } from "../../src/native/scan-photos.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { Panel, SectionTitle, useHue } from "../../src/ui/art.tsx";
import { useColumn } from "../../src/ui/column.tsx";
import { useThumbUri } from "../../src/ui/doc-row.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Surface } from "../../src/ui/ground.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { Button, Txt } from "../../src/ui/kit.tsx";
import { openCamera } from "../../src/ui/navigate.ts";
import { PaperThumb } from "../../src/ui/paper.tsx";
import { CopiesTool, KIND_ICON, type CopySideInput } from "../../src/ui/pictures/copies-tool.tsx";
import { sidesOf } from "../../src/ui/pictures/id-sides.ts";
import { Press } from "../../src/ui/press.tsx";
import { BusyOverlay } from "../../src/ui/progress.tsx";
import { pageInset, radius, useTheme } from "../../src/ui/theme.ts";
import { ToolScreen } from "../../src/ui/tool.tsx";
import { useBack } from "../../src/ui/use-back.ts";

const STORED = ["id_card", "passport", "drivers_license", "insurance_card"] as const;

export default function IdCopies() {
  const app = useApp();
  const { side } = useColumn();
  const { t, library } = app;
  const mainland = app.locale === "zh-Hans";
  const [kind, setKind] = useState<CardKindId>("id_card");
  const [sides, setSides] = useState<CopySideInput[]>([]);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => toastError(t, e);
  const fromCamera = useCameraPages("id_card_tool", (pages) => setSides((s) => [...s, ...pages]), fail);
  useBack(sides.length > 0 ? () => setSides([]) : null);

  const stored = useLibraryQuery(
    // Copies count as IDs too and are the newest of them: asked for enough that the cards themselves are among them.
    async () => (library ? (await Promise.all(STORED.map((type) => library.repo.listDocuments({ type, sort: "captured_at", limit: 60 })))).map((l) => l.filter((d) => !isDrawn(d)).slice(0, 12)).flat().sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)) : []),
    [library],
    [] as ListedDocument[],
  );
  const scan = (k: CardKindId) => {
    setKind(k);
    startFresh();
    openCamera(modeOfKind(k, mainland), { purpose: "id_card_tool" });
  };
  const work = async (fn: () => Promise<CopySideInput[]>) => {
    setBusy(true);
    try {
      const s = await fn();
      if (s.length > 0) setSides(s);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const openStored = (d: ListedDocument) => {
    setKind(kindOfType(d.type));
    void work(async () => sidesOf(d.id, await docs.state(d.id), null));
  };
  const album = async () => {
    try {
      const picked = await pickImages(true);
      if (picked.length > 0) void work(() => scanPhotos(picked.map((p) => p.uri), modeOfKind(kind, mainland)));
    } catch (e) {
      fail(e);
    }
  };

  if (sides.length > 0) return <CopiesTool key={sides[0]?.uri} sides={sides} kind={kind} onBack={() => setSides([])} onScan={() => scan(kind)} />;
  return (
    <ToolScreen title={t("tool2.copies")} bar={<Button kind="hero" icon="camera" title={t("pi.copies.scan", { kind: t("pi.kind.id_card") })} onPress={() => scan("id_card")} />}>
      {stored.length > 0 ? (
        <View>
          <SectionTitle title={t("pi.copies.stored")} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -(pageInset + side) }} contentContainerStyle={{ gap: 12, paddingHorizontal: pageInset + side, paddingVertical: 4 }}>
            {stored.map((d) => (
              <Stored key={d.id} doc={d} onPress={() => openStored(d)} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      <View>
        <SectionTitle title={t("pi.copies.new")} link={t("pi.add.photos")} onLink={() => void album()} />
        <KindGrid mainland={mainland} onPick={scan} />
      </View>
      <BusyOverlay visible={busy || fromCamera} art="copies" title={t("pi.copies.working")} />
    </ToolScreen>
  );
}

function Stored({ doc, onPress }: { doc: ListedDocument; onPress: () => void }) {
  const thumb = useThumbUri();
  return (
    <Press accessibilityRole="button" accessibilityLabel={doc.title} onPress={onPress} style={{ borderRadius: radius.card, overflow: "hidden" }}>
      <Panel style={{ width: 148, padding: 12, gap: 10 }}>
        <View style={{ height: 96, alignItems: "center", justifyContent: "center" }}>
          <PaperThumb uri={thumb(doc)} width={124} maxHeight={96} seed={doc.id} />
        </View>
        <Txt v="footnote" lines={1} style={{ fontWeight: "600" }}>
          {doc.title}
        </Txt>
      </Panel>
    </Press>
  );
}

function KindGrid({ mainland, onPick }: { mainland: boolean; onPick: (k: CardKindId) => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const { width } = useColumn();
  const hue = useHue("teal");
  const cell = Math.floor((width - pageInset * 2 - 24) / 3);
  return (
    <Panel style={{ padding: 6, flexDirection: "row", flexWrap: "wrap" }}>
      {cardKinds(mainland).filter((k) => k.id !== "business").map((k) => (
        <Press key={k.id} accessibilityRole="button" accessibilityLabel={t(`pi.kind.${k.id}`)} onPress={() => onPick(k.id)} ripple={false} scaleOnAndroid style={{ width: cell, paddingVertical: 14, paddingHorizontal: 4, alignItems: "center", gap: 8 }}>
          <Surface style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: hue.tint, backgroundImage: hue.css, alignItems: "center", justifyContent: "center" }}>
            <Icon name={KIND_ICON[k.id]} size={26} color={hue.text} filled />
          </Surface>
          <View style={{ alignItems: "center" }}>
            {/* Two lines: "Marriage certificate" ran into its neighbour. */}
            <Txt v="footnote" lines={2} style={{ fontWeight: "600", textAlign: "center" }}>
              {t(`pi.kind.${k.id}`)}
            </Txt>
            <Txt v="caption" color={c.textTertiary} lines={1} tabular style={{ letterSpacing: 0 }}>
              {k.sure ? `${i18n.number(k.w, { maximumFractionDigits: 0 })} × ${i18n.number(k.h, { maximumFractionDigits: 0 })}` : t("pi.kind.measure")}
            </Txt>
          </View>
        </Press>
      ))}
    </Panel>
  );
}
