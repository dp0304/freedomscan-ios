/**
 * ID wallet: cards and certificates of the library drawn as cards, with the numbers hidden until
 * asked for. The scans themselves stay where they are filed.
 */
import type { DocumentType } from "@freedomscan/schema";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { AppState, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { type HueName } from "@freedomscan/ui/tokens";
import { splitName } from "../src/lib/doc-line.ts";
import type { ListedDocument } from "../src/lib/library/types.ts";
import { fieldRows } from "../src/lib/pipeline/document.ts";
import { CARD_TYPES } from "../src/lib/smart.ts";
import { isoDate } from "../src/lib/time.ts";
import { walletShows } from "../src/lib/wallet-gate.ts";
import { authenticate, hasNoScreenLock } from "../src/native/platform.ts";
import { labelsOf } from "../src/native/quick-save.ts";
import { useApp } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { Panel, Scene, useHue } from "../src/ui/art.tsx";
import { useThumbUri } from "../src/ui/doc-row.tsx";
import { docTypeHue } from "../src/ui/glyphs.ts";
import { Canvas } from "../src/ui/ground.tsx";
import { Icon } from "../src/ui/icons.tsx";
import { BottomBar, Button, EmptyState, IconButton, ToggleRow, Txt } from "../src/ui/kit.tsx";
import { NavBar, useUnder } from "../src/ui/nav-bar.tsx";
import { openCamera, openToolOn } from "../src/ui/navigate.ts";
import { PaperThumb } from "../src/ui/paper.tsx";
import { Press, spokenActions } from "../src/ui/press.tsx";
import { sheets } from "../src/ui/sheet-store.ts";
import { alpha, pageInset, radius, useTheme } from "../src/ui/theme.ts";

/** Cards that lie on each other are told apart by their colour. */
const CARD_HUE: Partial<Record<DocumentType, HueName>> = { id_card: "teal", passport: "cobalt", drivers_license: "violet", insurance_card: "sky", certificate: "amber", business_card: "ink" };
const NUMBER_KEYS = ["idNumber", "passportNumber", "licenseNumber", "memberId", "memberNumber", "policyNumber", "certificateNumber", "phone"];

export default function Wallet() {
  const { t, library, settings, update } = useApp();
  const thumb = useThumbUri();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { under, onScroll } = useUnder();
  const [screenLock, setScreenLock] = useState<boolean | null>(null);
  const [opened, setOpened] = useState(false);
  const docs = useLibraryQuery(
    async () => {
      if (!library) return null;
      const all = (await library.repo.listDocuments()).filter((d) => CARD_TYPES.includes(d.type));
      return all.sort((a, b) => CARD_TYPES.indexOf(a.type) - CARD_TYPES.indexOf(b.type) || b.capturedAt.localeCompare(a.capturedAt));
    },
    [library],
    null as ListedDocument[] | null,
  );
  const unlock = async () => {
    if (await authenticate(t("wl.title"), t("common.cancel"))) setOpened(true);
  };
  useEffect(() => {
    // A PIN alone is a lock too: the question is not whether there is a finger or a face.
    void hasNoScreenLock().then((none) => {
      setScreenLock(!none);
      if (settings.walletLock && !none) void unlock();
    });
    // Put away with the cards on the screen: whoever takes the phone next is asked again.
    const sub = AppState.addEventListener("change", (state) => void (state === "background" && setOpened(false)));
    return () => sub.remove();
  }, []);
  const setLock = async (on: boolean) => {
    if (!(await authenticate(t("wl.lock"), t("common.cancel")))) return;
    // Whoever switched it on has just been asked.
    setOpened(true);
    update((s) => ({ ...s, walletLock: on }));
  };
  const add = () => openCamera("id_card", {});
  const cardW = Math.min(width - pageInset * 2, 460);
  if (!walletShows({ lock: settings.walletLock, screenLock, opened }))
    return (
      <Canvas>
        <NavBar title={t("wl.title")} />
        <View style={{ flex: 1, justifyContent: "center", paddingHorizontal: 32, paddingBottom: 80 }}>
          <EmptyState icon="lock" title={t("wl.locked")}>
            <Button icon="lock" title={t("wl.unlock")} onPress={() => void unlock()} />
          </EmptyState>
        </View>
      </Canvas>
    );
  return (
    <Canvas>
      <NavBar title={t("wl.title")} line={under} subtitle={docs?.length ? t("common.documents", { count: docs.length }) : undefined} />
      <ScrollView onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset, paddingTop: 6, paddingBottom: 24 + (docs?.length ? 0 : insets.bottom), gap: 12, alignItems: "center" }}>
        {docs?.length === 0 ? (
          <View style={{ alignItems: "center", paddingTop: 28, gap: 8 }}>
            <Scene name="id_card" width={230} />
            <Txt v="title" center style={{ marginTop: 10 }}>
              {t("wl.empty")}
            </Txt>
            <Txt v="secondary" color={c.textSecondary} center style={{ maxWidth: 300 }}>
              {t("wl.empty.body")}
            </Txt>
          </View>
        ) : null}
        {docs?.map((d) => <WalletCard key={d.id} doc={d} width={cardW} thumb={thumb(d)} />)}
        {screenLock ? (
          <Panel style={{ width: cardW, overflow: "hidden", marginTop: 6 }}>
            <ToggleRow
              icon="lock"
              title={t("wl.lock")}
              desc={t("wl.lock.d")}
              value={settings.walletLock}
              onChange={(v) => void setLock(v)}
            />
          </Panel>
        ) : null}
      </ScrollView>
      <BottomBar>
        <Button kind="hero" icon="scan" title={t("wl.add")} onPress={add} />
      </BottomBar>
    </Canvas>
  );
}

/** The scan on its colour, and beside it what somebody asks for at a counter. */
function WalletCard({ doc, width, thumb }: { doc: ListedDocument; width: number; thumb: string | null }) {
  const { t, i18n } = useApp();
  const { c, shadow, scheme } = useTheme();
  const [reveal, setReveal] = useState(false);
  const tone = useHue(CARD_HUE[doc.type] ?? docTypeHue(doc.type));
  const rows = fieldRows(doc.meta, labelsOf(i18n, doc.type), { reveal });
  const value = (key: string) => rows.find((r) => r.key === key && r.value !== null)?.display;
  const name = value("name") ?? value("holder") ?? value("company") ?? splitName(doc.title).name;
  const number = rows.find((r) => (NUMBER_KEYS.includes(r.key) || r.sensitive) && r.value !== null && r.display);
  const expiry = doc.meta.fields.find((f) => f.key === "expiryDate" || f.key === "validUntil")?.value;
  const until = typeof expiry === "string" ? expiry.slice(0, 10) : null;
  const expired = until !== null && until < isoDate(new Date());
  const ink = tone.text;
  const soft = alpha(ink, 0.9);
  const chip = alpha(ink, 0.12);
  const copies = () => openToolOn("copies", doc.id);
  const share = () => sheets.open({ kind: "share", id: doc.id });
  return (
    <Press
      ground="surface"
      accessibilityRole="button"
      accessibilityLabel={[i18n.docType(doc.type), name, until ? i18n.date(until) : null].filter(Boolean).join(", ")}
      onPress={() => router.push({ pathname: "/document/[id]", params: { id: doc.id } })}
      {...spokenActions([{ label: t("wl.copies"), run: copies }, { label: t("common.share"), run: share }, ...(number ? [{ label: t(reveal ? "wl.hide" : "wl.show"), run: () => setReveal(!reveal) }] : [])])}
      style={{ width, minHeight: 132, borderRadius: radius.xl, backgroundColor: tone.tint, backgroundImage: `linear-gradient(140deg, ${tone.tint} 0%, ${tone.tint2} 100%)`, boxShadow: shadow.sm, overflow: "hidden", flexDirection: "row", gap: 14, padding: 14 }}
    >
      <View style={{ position: "absolute", right: -60, top: -70, width: 240, height: 240, borderRadius: 120, backgroundColor: alpha(tone.soft, scheme === "dark" ? 0.07 : 0.22) }} />
      <View style={{ width: 104, minHeight: 104, alignItems: "center", justifyContent: "center" }}>
        <PaperThumb uri={thumb} width={102} maxHeight={102} seed={doc.id} />
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 }}>
          <Txt v="footnote" weight="500" color={soft} lines={1} style={{ flex: 1 }}>
            {i18n.docType(doc.type)}
          </Txt>
          <Press accessibilityRole="button" accessibilityLabel={t("wl.copies")} onPress={copies} hitSlop={6} style={{ minHeight: 34, borderRadius: 17, paddingHorizontal: 12, justifyContent: "center", backgroundColor: chip, overflow: "hidden" }}>
            <Txt v="label" color={ink} lines={1} style={{ letterSpacing: 0 }}>
              {t("wl.copies")}
            </Txt>
          </Press>
          <IconButton icon="share" label={t("common.share")} size={34} color={ink} style={{ backgroundColor: chip }} onPress={share} />
        </View>
        <View style={{ flex: 1, justifyContent: "center", gap: 3 }}>
          <Txt v="headline" color={ink} lines={2}>
            {name}
          </Txt>
          {number ? (
            <Press accessibilityRole="button" accessibilityLabel={`${t(reveal ? "wl.hide" : "wl.show")}: ${number.label}`} onPress={() => setReveal(!reveal)} hitSlop={10} ripple={false} style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start" }}>
              <Txt v="secondary" weight="500" color={ink} tabular lines={1} style={{ letterSpacing: 0.6, flexShrink: 1 }}>
                {number.display}
              </Txt>
              <Icon name={reveal ? "eyeOff" : "eye"} size={18} color={soft} />
            </Press>
          ) : null}
          {until ? (
            <Txt v="footnote" color={expired ? c.danger : soft} weight={expired ? "600" : "400"} lines={1} tabular>
              {t(expired ? "wl.expired" : "wl.until", { date: i18n.date(until) })}
            </Txt>
          ) : null}
        </View>
      </View>
    </Press>
  );
}
