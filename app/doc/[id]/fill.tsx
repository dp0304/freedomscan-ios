/**
 * Filling in a form (§8.14): its blanks light up, a card of the user's data fills them at once, a tap opens
 * one to write in. The canvas and the undo steps are the page editor's; "Done" makes one new version.
 */
import { isFilled } from "@freedomscan/core/sheet";
import type { FoundBlank as Blank } from "@freedomscan/ocr/blanks";
import type { ProfileCard } from "@freedomscan/schema";
import { isAnswer } from "@freedomscan/studio/forms";
import type { StageEvent, StageState } from "@freedomscan/studio/types";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { handTyped, useCards } from "../../../src/native/card-store.ts";
import { docs } from "../../../src/native/docs.ts";
import { engine } from "../../../src/native/engine/index.ts";
import type { InkItem } from "../../../src/native/ink-store.ts";
import { pickImages, takePhoto } from "../../../src/native/platform.ts";
import { PageStage, type PageStageRef } from "../../../src/native/stage.tsx";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument } from "../../../src/state/docs.ts";
import { usePref } from "../../../src/state/prefs.ts";
import { isoDate } from "../../../src/lib/time.ts";
import { DARK_BAR_H, DarkBarAction, DarkScreen, DarkTopBar } from "../../../src/ui/dark.tsx";
import { INK_COLORS } from "../../../src/ui/editor/controls.tsx";
import { ActivityIndicator } from "../../../src/ui/ground.tsx";
import { InkFromPhoto, SignaturePad } from "../../../src/ui/editor/ink-panel.tsx";
import { askToLeaveEdit, useGoOn } from "../../../src/ui/editor/left.tsx";
import { useEditor } from "../../../src/ui/editor/use-editor.ts";
import { toastError } from "../../../src/ui/errors.ts";
import { BlankBar, useBlankName } from "../../../src/ui/forms/blank-bar.tsx";
import { FillPanel } from "../../../src/ui/forms/fill-panel.tsx";
import { ListSheet } from "../../../src/ui/forms/list-sheet.tsx";
import { SignSheet } from "../../../src/ui/forms/sign-sheet.tsx";
import { type Fill, useFill } from "../../../src/ui/forms/use-fill.ts";
import { WhoseSheet } from "../../../src/ui/forms/whose-sheet.tsx";
import { EmptyState, IconButton, MenuList, Sheet, Txt, useKeyboardHeight } from "../../../src/ui/kit.tsx";
import { goBack } from "../../../src/ui/nav-bar.tsx";
import { BusyOverlay } from "../../../src/ui/progress.tsx";
import { camera, DARK_THEME, isIOS, onCamera } from "../../../src/ui/theme.ts";
import { toast, useToastLift } from "../../../src/ui/toast.tsx";
import { useBack } from "../../../src/ui/use-back.ts";

export default function FillScreen() {
  const { t, i18n } = useApp();
  const { id, page } = useLocalSearchParams<{ id: string; page?: string }>();
  const open = useDocument(id);
  if (open === null)
    return (
      <DarkScreen>
        <DarkTopBar title="" left={<IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={goBack} />} />
        <EmptyState icon="doc" title={t("er.gone")} />
      </DarkScreen>
    );
  if (!open) return <DarkScreen>{null}</DarkScreen>;
  return (
    <DarkScreen>
      <FillPages docId={id} first={page} title={open.doc.meta.title} date={i18n.date(new Date())} />
    </DarkScreen>
  );
}

const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

function FillPages({ docId, first, title, date }: { docId: string; first: string | undefined; title: string; date: string }) {
  const { t, region, locale } = useApp();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const stage = useRef<PageStageRef>(null);
  const cards = useCards();
  const [color, setColor] = usePref<string>("form.color", INK_COLORS[1], isColor);
  const [lastCard, setLastCard] = usePref<string>("form.card", "");
  const [panelH, setPanelH] = useState(170);
  const [barH, setBarH] = useState(150);
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const [whose, setWhose] = useState(false);
  const [pad, setPad] = useState(false);
  const [photo, setPhoto] = useState<{ uri: string; width: number; height: number } | null>(null);
  const [taking, setTaking] = useState(false);
  const [flat, setFlat] = useState(false);
  const failed = (e: unknown) => toastError(t, e);
  const ed = useEditor({ docId, kind: "fill" }, first, title, date, () => stage.current?.visible() ?? null, failed, () => toast(t("el.old"), { tone: "warning" }));
  const opts = useMemo(() => ({ region, locale, today: isoDate(new Date()) }), [region, locale]);
  const fill = useFill(ed, opts, color, failed);
  const card = cards.find((c) => c.id === lastCard) ?? cards[0] ?? null;
  /** The card that was used on this form: only that one is surely about the same person. */
  const [used, setUsed] = useState<string | null>(null);
  const about = cards.find((c) => c.id === used) ?? null;
  if (ed && fill && !ed.left) ed.aside.current = { doubts: fill.doubtful, card: used };
  useGoOn(ed, fill?.settled ?? false, ({ aside }) => {
    fill?.take(aside?.doubts ?? []);
    setUsed(aside?.card ?? null);
  });

  const blank = fill?.open ?? null;
  const signing = blank?.kind === "signature" ? blank : null;
  const choosing = blank?.kind === "dropdown" ? blank : null;
  const typing = blank !== null && !signing && !choosing;
  // Hardly a paper knows the telephone and the address: what was typed for them is offered to the card.
  const news = fill?.begun && blank === null && !saving && (about || cards.length === 0) ? fill.news(about) : [];
  useEffect(() => ed?.setTool({ tool: "select", place: true }), [ed === null || ed === undefined]);

  const leave = () => ed && askToLeaveEdit(t, ed);
  useBack(
    pad || photo
      ? () => {
          setPad(false);
          setPhoto(null);
        }
      : saving
        ? () => undefined
        : ed?.dirty
          ? leave
          : null,
  );

  const bottom = typing ? Math.max(keyboard, insets.bottom) + barH : panelH;
  useToastLift(bottom);
  const spots = fill?.spots;
  const state: StageState | null = useMemo(
    () =>
      ed && ed.page.image.uri
        ? {
            image: ed.page.image,
            layers: ed.page.layers,
            selected: ed.selected?.id ?? null,
            tool: ed.tool,
            assets: ed.page.assets,
            hotspots: spots,
            insets: { top: insets.top + DARK_BAR_H, right: 0, bottom, left: 0 },
            theme: { background: camera.background, accent: DARK_THEME.c.primary, handle: "#FFFFFF" },
            page: ed.info,
          }
        : null,
    [ed?.page, ed?.selected?.id, ed?.tool, ed?.index, JSON.stringify(spots), insets.top, bottom],
  );

  // The open blank stays in sight above the keyboard; afterwards the whole page is there again.
  const area = typing ? fill!.area : null;
  const was = useRef(false);
  useEffect(() => {
    if (area) stage.current?.zoomTo({ area });
    else if (was.current) stage.current?.fit();
    was.current = area !== null;
  }, [blank?.name, typing, bottom, ed?.index]);

  const use = (c: ProfileCard, again = false) => {
    setWhose(false);
    setLastCard(c.id);
    setUsed(c.id);
    const n = fill?.apply(c) ?? 0;
    if (n > 0 || !again) toast(n > 0 ? t("ff.card.done", { count: n }) : t("ff.card.none"), { tone: n > 0 ? "success" : "warning" });
  };
  // Back from a card that was made or has more on it now: the form takes it at once.
  const waiting = useRef<ReadonlyMap<string, string> | null>(null);
  const latest = useRef({ cards, use });
  latest.current = { cards, use };
  useFocusEffect(
    useCallback(() => {
      const before = waiting.current;
      waiting.current = null;
      const made = before && latest.current.cards.find((c) => before.get(c.id) !== c.updatedAt);
      if (made) latest.current.use(made, before.has(made.id));
    }, []),
  );
  const toCard = (id?: string) => {
    waiting.current = new Map(cards.map((c) => [c.id, c.updatedAt]));
    handTyped(Object.fromEntries((fill?.news(about) ?? []).map((o) => [o.key, o.value])));
    router.push({ pathname: "/me/card", params: { from: "form", ...(id ? { id, add: "1" } : {}) } });
  };
  const make = () => {
    setWhose(false);
    toCard();
  };

  if (ed === null) return <DarkTopBar title={t("ed.title")} left={<IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={goBack} />} />;

  const onEvent = (e: StageEvent) => {
    if (!ed || !fill) return;
    if (e.type === "layers") ed.layers(e.layers);
    else if (e.type === "select") {
      if (e.id !== null) fill.pick(e.id);
      else ed.select(null);
    } else if (e.type === "edit-text") fill.pick(e.id);
    else if (e.type === "tap") fill.tap(e.x, e.y);
    else if (e.type === "undo") ed.undo?.();
    else if (e.type === "redo") ed.redo?.();
    else if (e.type === "error") console.warn(`Form: ${e.message}`);
  };
  const save = async () => {
    if (!ed || saving) return;
    fill?.show(null);
    const answers = fill?.answers?.();
    const lock = flat && answers !== undefined;
    if (!ed.dirty && !lock) {
      goBack();
      return;
    }
    setSaving({ done: 0, total: 1 });
    try {
      const write = async () => {
        if (!answers || (!lock && Object.keys(answers.values).length === 0)) return false;
        await docs.fillForm(docId, { ...answers, flat: lock });
        return true;
      };
      const stored = ed.dirty ? await ed.save((done, total) => setSaving({ done, total }), answers && { write, isAnswer }) : Number(await write());
      goBack();
      // Nothing new: "Undo" would take back something else.
      if (stored === 0) return;
      toast(t("ed.saved"), { tone: "success", action: { label: t("ed.undo"), onPress: () => void docs.undoLast(docId).catch((e: unknown) => toastError(t, e)) } });
    } catch (e) {
      setSaving(null);
      toastError(t, e);
    }
  };
  const sign = (i: InkItem) => {
    setPad(false);
    setPhoto(null);
    if (signing) fill?.sign(signing, i, color);
    fill?.show(null);
  };
  const fromPhoto = async (take: boolean) => {
    setTaking(false);
    // iOS shows its picker only when the sheet is gone.
    if (isIOS) await new Promise((r) => setTimeout(r, 350));
    try {
      const got = take ? await takePhoto() : (await pickImages(false))[0];
      if (!got) return;
      const [one] = await engine.call("image.convert", { uris: [got.uri], format: "jpg", maxSide: 2400 });
      if (one) setPhoto({ uri: one.uri, width: one.width, height: one.height });
    } catch (e) {
      toastError(t, e);
    }
  };
  const turn = () => {
    fill?.show(null);
    router.replace({ pathname: "/doc/[id]/pages", params: { id: docId } });
  };

  return (
    <View style={{ flex: 1 }}>
      {ed && state ? <PageStage ref={stage} state={state} onEvent={onEvent} accessibilityLabel={t("ed.page", { n: ed.index + 1, total: ed.total })} style={StyleSheet.absoluteFill} /> : null}
      {!state ? (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
          <ActivityIndicator color={onCamera} />
        </View>
      ) : null}

      <View style={{ position: "absolute", left: 0, right: 0, top: 0, paddingTop: insets.top, backgroundColor: camera.background }}>
        <View style={{ height: DARK_BAR_H, flexDirection: "row", alignItems: "center", paddingHorizontal: 8 }}>
          <IconButton size={44} icon="close" color={onCamera} label={t("common.close")} onPress={() => (ed?.dirty ? leave() : goBack())} />
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
            {ed && ed.total > 1 ? (
              <>
                <IconButton size={40} icon="chevronBack" color={onCamera} label={t("ed.prev")} disabled={ed.index === 0} onPress={() => (fill?.show(null), ed.go(ed.index - 1))} />
                <Txt v="subhead" color={onCamera} tabular style={{ minWidth: 44, textAlign: "center" }}>
                  {`${ed.index + 1} / ${ed.total}`}
                </Txt>
                <IconButton size={40} icon="chevron" color={onCamera} label={t("ed.next")} disabled={ed.index === ed.total - 1} onPress={() => (fill?.show(null), ed.go(ed.index + 1))} />
              </>
            ) : null}
          </View>
          <IconButton size={44} icon="undo" color={onCamera} label={t("ed.undo")} disabled={!ed?.undo} onPress={() => ed?.undo?.()} />
          <IconButton size={44} icon="redo" color={onCamera} label={t("ed.redo")} disabled={!ed?.redo} onPress={() => ed?.redo?.()} />
          <View style={{ width: 6 }} />
          <DarkBarAction label={t("common.done")} disabled={!ed} onPress={() => void save()} />
        </View>
      </View>

      <View
        onLayout={(e) => setPanelH(Math.round(e.nativeEvent.layout.height))}
        // Writing has its own bar in this place.
        pointerEvents={typing ? "none" : "auto"}
        accessibilityElementsHidden={typing}
        importantForAccessibility={typing ? "no-hide-descendants" : "auto"}
        style={{ position: "absolute", left: 0, right: 0, bottom: 0, opacity: typing ? 0 : 1, backgroundColor: camera.panel, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 6, paddingBottom: Math.max(insets.bottom, 8) }}
      >
        {fill ? (
          <FillPanel
            fill={fill}
            cards={cards}
            color={color}
            onColor={(c) => {
              setColor(c);
              fill.recolor(c);
            }}
            flat={flat}
            onFlat={setFlat}
            onCard={() => (cards.length === 0 ? make() : cards.length === 1 ? use(cards[0]!) : setWhose(true))}
            news={news}
            onKeep={() => (about ? toCard(about.id) : make())}
            onTurn={turn}
          />
        ) : (
          <View style={{ height: 120 }} />
        )}
      </View>
      {fill && blank && typing ? <BlankBar fill={fill} blank={blank} card={card} cards={cards} bottom={Math.max(keyboard, insets.bottom)} onHeight={setBarH} /> : null}

      {fill ? <ChoiceSheet fill={fill} blank={choosing} /> : null}
      <WhoseSheet visible={whose} cards={cards} onClose={() => setWhose(false)} onPick={use} onNew={make} />
      <SignSheet
        visible={signing !== null && !pad && !photo && !taking}
        signed={signing !== null && fill !== null && isFilled(fill.valueOf(signing))}
        tint={color}
        onClose={() => fill?.show(null)}
        onUse={sign}
        onDraw={() => setPad(true)}
        onPhoto={() => setTaking(true)}
        onRemove={() => {
          if (signing) fill?.write(signing, false);
          fill?.show(null);
        }}
      />
      <Sheet visible={taking} onClose={() => setTaking(false)} title={t("ed.photo.where")} closeLabel={t("common.close")}>
        <MenuList
          items={[
            { icon: "camera", label: t("ed.photo.camera"), onPress: () => void fromPhoto(true) },
            { icon: "photos", label: t("ed.photo.gallery"), onPress: () => void fromPhoto(false) },
          ]}
        />
      </Sheet>
      {pad ? <SignaturePad onClose={() => setPad(false)} onDone={sign} /> : null}
      {photo ? <InkFromPhoto kind="signature" photo={photo} onClose={() => setPhoto(null)} onDone={sign} /> : null}
      <BusyOverlay visible={Boolean(ed?.left)} art="fill_form" title={t("el.busy")} cancelLabel={t("common.close")} onCancel={goBack} />
      <BusyOverlay visible={saving !== null} art="sign" title={t("ed.saving")} value={saving && saving.total > 1 ? saving.done / saving.total : null} />
    </View>
  );
}

/** The list of a PDF form. It keeps its words while it slides away. */
function ChoiceSheet({ fill, blank }: { fill: Fill; blank: Blank | null }) {
  const name = useBlankName(fill);
  const last = useRef(blank);
  if (blank) last.current = blank;
  const b = last.current;
  if (!b) return null;
  const value = fill.valueOf(b);
  return (
    <ListSheet
      visible={blank !== null}
      title={name(b)}
      options={b.options ?? []}
      value={typeof value === "string" ? value : ""}
      onClose={() => fill.show(null)}
      onPick={(v) => {
        fill.write(b, v);
        fill.show(null);
      }}
    />
  );
}
