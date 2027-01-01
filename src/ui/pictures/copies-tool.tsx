/**
 * Copies of cards and booklets at their real size (證件複印件): the printed page on screen, what the
 * copy is for written across it, and the few things people change.
 */
import { useMemo, useState } from "react";

import { cardKind, cardKinds, isPersonal, sideSize, type CardKind, type CardKindId } from "../../lib/pictures/card-kinds.ts";
import { copyCounts, layoutCopyPage, type CopyArrange } from "../../lib/pictures/copy-layout.ts";
import { COPY_REASONS, copyMark } from "../../lib/pictures/copy-marks.ts";
import { isoDate } from "../../lib/time.ts";
import type { FolderRecord, ListedDocument } from "../../lib/library/types.ts";
import { PAPER_MM } from "../../native/copies.ts";
import { homePaper } from "../../native/country.ts";
import { engine } from "../../native/engine/index.ts";
import { keepAndOpen, printPictures, sharePictures, toAlbum, type OutPicture } from "../../native/picture-out.ts";
import { useApp } from "../../state/app.tsx";
import { usePref } from "../../state/prefs.ts";
import { useColumn } from "../column.tsx";
import { TextSheet } from "../edit-sheets.tsx";
import { toastError } from "../errors.ts";
import { Surface, View } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Button, Chip, IconButton, Sheet, TextField, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { PaperThumb } from "../paper.tsx";
import { BusyOverlay } from "../progress.tsx";
import { radius, useTheme } from "../theme.ts";
import { AddPictures } from "./add-pictures.tsx";
import { CropModal } from "./crop-modal.tsx";
import { PictureTools } from "./picture-tools.tsx";
import { SheetPager } from "./sheet-pager.tsx";
import { InStrip, OptionRows, OptionStrip, OptionTile, StagePill, Studio, WordChoice } from "./studio.tsx";
import { useJob, useRender } from "./use-render.ts";

export interface CopySideInput {
  uri: string;
  width: number;
  height: number;
}

type TabId = "place" | "sides" | "color" | "mark" | "paper";
type Look = "color" | "gray" | "copy";
type Dense = "1" | "2" | "3" | "page";
type Paper = keyof typeof PAPER_MM;
const ARRANGE: readonly CopyArrange[] = ["stack", "row", "top"];
const isArrange = (v: unknown): v is CopyArrange => ARRANGE.includes(v as CopyArrange);
const LOOKS: readonly Look[] = ["color", "gray", "copy"];
const isLook = (v: unknown): v is Look => LOOKS.includes(v as Look);
const DENSE: readonly Dense[] = ["1", "2", "3", "page"];
const isDense = (v: unknown): v is Dense => DENSE.includes(v as Dense);
const PAPERS: readonly Paper[] = ["a4", "a5", "letter"];
const isPaper = (v: unknown): v is Paper => PAPERS.includes(v as Paper);

export function CopiesTool({ sides: given, kind: givenKind, folder, of, onScan, onBack }: { sides: readonly CopySideInput[]; kind: CardKindId; /** Where the copy is kept; default: the folder for IDs. */ folder?: FolderRecord | null; /** The stored document that is copied. */ of?: Pick<ListedDocument, "title" | "type" | "sensitivity">; /** Take one more side or card with the camera. */ onScan?: () => void; onBack?: () => void }) {
  const app = useApp();
  const { t, i18n } = app;
  const { c } = useTheme();
  const { side: free } = useColumn();
  const mainland = app.locale === "zh-Hans";
  const [extra, setExtra] = useState<CopySideInput[]>([]);
  const [changed, setChanged] = useState<Record<string, CopySideInput | null>>({});
  const [order, setOrder] = useState<string[] | null>(null);
  const [kindId, setKindId] = useState<CardKindId>(givenKind);
  const [own, setOwn] = useState<{ w: number; h: number } | null>(null);
  const [chosenTab, setTab] = useState<TabId>("place");
  const [arrange, setArrange] = usePref<CopyArrange>("copies.arrange", "stack", isArrange);
  const [copies, setCopies] = useState(1);
  const [look, setLook] = usePref<Look>("copies.look", "color", isLook);
  // What the last copy of an ID was for is offered again; other papers start without a mark.
  const [lastReason, setLastReason] = usePref<string>("copies.mark", "");
  const [paperReason, setPaperReason] = useState("");
  const [reason, setReason] = isPersonal(givenKind) ? [lastReason, setLastReason] : [paperReason, setPaperReason];
  const [dated, setDated] = usePref<boolean>("copies.dated", false);
  const [dense, setDense] = usePref<Dense>("copies.dense", "2", isDense);
  const [paper, setPaper] = usePref<Paper>("copies.paper", homePaper(), isPaper);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | "kind" | "add" | "text">(null);
  const [cutting, setCutting] = useState<{ key: string; side: CopySideInput } | null>(null);
  const [at, setAt] = useState(0);
  const job = useJob();

  const kind: CardKind = { ...cardKind(kindId, mainland), ...(own ?? {}) };
  // Sides by where they came from: changed ones keep their place, taken-out ones are null.
  const sides = useMemo(() => {
    const all = [...given, ...extra].map((s) => ({ key: s.uri, side: s.uri in changed ? changed[s.uri] : s })).filter((x): x is { key: string; side: CopySideInput } => Boolean(x.side));
    return order ? [...all].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)) : all;
  }, [given, extra, changed, order]);
  const sized = sides.map(({ side }) => ({ uri: side.uri, ...sideSize(kind, side), radius: kind.radius }));
  const most = sized.length > 0 ? layoutCopyPage({ sides: sized, paper: PAPER_MM[paper], arrange }).most : 1;
  // A page as large as the paper has only one place on it.
  const full = sized.length > 0 && sized.every((s) => s.w > PAPER_MM[paper].w * 0.9 || s.h > PAPER_MM[paper].h * 0.9);
  const tab = full && chosenTab === "place" ? "mark" : chosenTab;
  const counts = copyCounts(most);
  const n = Math.min(copies, most);
  const mark = copyMark(reason, dated ? isoDate(new Date()) : null, app.locale);
  const call = {
    sides: sized,
    paper: PAPER_MM[paper],
    arrange,
    copies: n,
    look,
    // Which side is the front is only looked for until the user puts them in order.
    sort: order === null && kind.sides === 2 && sized.length === 2,
    ...(mark ? { mark: { text: mark, density: dense === "page" ? (2 as const) : (Number(dense) as 1 | 2 | 3), over: dense === "page" ? ("page" as const) : ("sides" as const) } } : {}),
  };
  const shown = useRender(sized.length > 0 ? (signal) => engine.call("copies.pages", { ...call, dpi: 130 }, { signal }) : null, [JSON.stringify(call)]);
  const pages = shown.value?.pages ?? [];
  const page = Math.min(at, Math.max(0, pages.length - 1));
  const personal = isPersonal(kindId);
  const name = t("pi.copies.name", { kind: !personal && of ? of.title : t(`pi.kind.${kindId}`) });
  const low = shown.value?.density.some((d) => d < 150) ?? false;
  const small = (shown.value?.scale ?? 1) < 0.99;

  const run = (what: string, fn: (pages: OutPicture[], signal: AbortSignal) => Promise<unknown>) =>
    job
      .run(what, async (signal) => {
        const made = await engine.call("copies.pages", { ...call, dpi: 300 }, { lane: "bg", signal });
        await fn(made.pages.map((p) => ({ ...p, dpi: made.dpi })), signal);
      })
      .catch((e: unknown) => toastError(t, e));
  const chosen = sides.find((s) => s.key === selected);
  const change = async (key: string, side: CopySideInput, how: { turn?: 90; quad?: NonNullable<Parameters<typeof engine.call<"photo.cut">>[1]["quad"]> }) => {
    try {
      const r = await engine.call("photo.cut", { uri: side.uri, ...how, quality: 0.95 });
      setChanged((m) => ({ ...m, [key]: { uri: r.uri, width: r.width, height: r.height } }));
    } catch (e) {
      toastError(t, e);
    }
  };
  const swap = () => setOrder((o) => [...(o ?? (shown.value?.swapped ? [...sides].reverse() : sides).map((s) => s.key))].reverse());
  const sizeText = `${i18n.number(kind.w, { maximumFractionDigits: 1 })} × ${i18n.number(kind.h, { maximumFractionDigits: 1 })} mm`;
  const dark = c.text;

  return (
    <>
      <Studio<TabId>
        title={t("tool2.copies")}
        subtitle={`${t(`pi.kind.${kindId}`)} · ${sizeText}`}
        onTitle={() => setSheet("kind")}
        titleHint={t("pi.copies.kind")}
        onBack={onBack}
        actions={sides.length > 0 ? <IconButton icon="plus" label={t("pi.copies.more")} size={44} onPress={() => setSheet("add")} /> : undefined}
        stage={(box) => <SheetPager pages={pages} at={page} onAt={setAt} width={box.width} height={box.height} />}
        wait={shown}
        float={
          chosen ? (
            <PictureTools
              tools={[
                { icon: "rotate", label: t("pi.turn"), onPress: () => void change(chosen.key, chosen.side, { turn: 90 }) },
                { icon: "crop", label: t("pi.cut"), onPress: () => setCutting(chosen) },
                { icon: "sort", label: t("pi.copies.swap"), disabled: sides.length < 2, onPress: swap },
                {
                  icon: "trash",
                  label: t("common.remove"),
                  disabled: sides.length < 2,
                  onPress: () => {
                    setSelected(null);
                    setChanged((m) => ({ ...m, [chosen.key]: null }));
                  },
                },
              ]}
            />
          ) : low ? (
            <StagePill icon="info" text={t("pi.copies.soft")} />
          ) : small ? (
            <StagePill icon="info" text={t("pi.copies.smaller", { percent: Math.round((shown.value?.scale ?? 1) * 100) })} />
          ) : pages.length > 1 ? (
            <StagePill text={`${page + 1} / ${pages.length}`} label={t("common.pageOf", { page: page + 1, total: pages.length })} />
          ) : null
        }
        tabs={[
          ...(full ? [] : [{ id: "place" as const, icon: "layout" as const, label: t("pi.tab.place") }]),
          { id: "mark", icon: "watermark", label: t("pi.tab.mark"), dot: Boolean(mark) },
          { id: "color", icon: "contrast", label: t("pi.tab.color") },
          { id: "paper", icon: "doc", label: t("pi.tab.paper") },
          { id: "sides", icon: "idCard", label: t("pi.tab.sides") },
        ]}
        tab={tab}
        onTab={(v) => {
          setTab(v);
          setSelected(null);
        }}
        options={
          tab === "place" ? (
            <OptionStrip>
              {ARRANGE.map((a) => (
                <OptionTile key={a} label={t(`pi.place.${a}`)} on={arrange === a} onPress={() => setArrange(a)}>
                  <PlaceDrawing sides={sized} paper={PAPER_MM[paper]} arrange={a} on={arrange === a} />
                </OptionTile>
              ))}
              {counts.length > 1 ? <View style={{ width: 1, height: 56, backgroundColor: c.border, marginHorizontal: 4 }} /> : null}
              {counts.length > 1
                ? counts.map((v) => (
                    <OptionTile key={v} width={56} label={t("pi.copies.times", { count: v })} on={n === v} onPress={() => setCopies(v)}>
                      <Txt v="title" color={n === v ? c.primaryText : c.textSecondary} tabular>
                        {`×${v}`}
                      </Txt>
                    </OptionTile>
                  ))
                : null}
            </OptionStrip>
          ) : tab === "mark" ? (
            <OptionRows>
              <OptionStrip style={{ paddingVertical: 4 }}>
                <Chip label={t("pi.mark.none")} selected={reason === ""} onPress={() => setReason("")} />
                <Chip icon="edit" label={reason && !COPY_REASONS.includes(reason as never) ? reason : t("pi.mark.own")} selected={Boolean(reason) && !COPY_REASONS.includes(reason as never)} onPress={() => setSheet("text")} />
                {COPY_REASONS.map((r) => (
                  <InStrip key={r} on={reason === r}>
                    <Chip label={copyMark(r, null, app.locale)} selected={reason === r} onPress={() => setReason(r)} />
                  </InStrip>
                ))}
              </OptionStrip>
              {reason ? (
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <View style={{ flex: 1 }}>
                    <WordChoice label={t("pi.mark.dense")} value={dense} onChange={setDense} options={DENSE.map((v) => ({ value: v, label: t(`pi.mark.dense.${v}`) }))} />
                  </View>
                  <View style={{ paddingRight: 16 + free }}>
                    <Chip icon="calendar" label={t("pi.mark.date")} selected={dated} onPress={() => setDated(!dated)} />
                  </View>
                </View>
              ) : (
                <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 18 + free }}>
                  {t("pi.mark.why")}
                </Txt>
              )}
            </OptionRows>
          ) : tab === "color" ? (
            <OptionStrip>
              {LOOKS.map((l) => (
                <OptionTile key={l} width={92} label={t(`pi.look.${l}`)} on={look === l} onPress={() => setLook(l)}>
                  <LookDrawing look={l} />
                </OptionTile>
              ))}
            </OptionStrip>
          ) : tab === "paper" ? (
            <WordChoice label={t("pi.size")} value={paper} onChange={setPaper} options={PAPERS.map((p) => ({ value: p, label: p === "letter" ? "Letter" : p.toUpperCase() }))} />
          ) : (
            <OptionStrip gap={12}>
              {sides.map((s, i) => {
                const on = selected === s.key;
                return (
                  <Press ground={on ? "surface" : undefined} key={s.key} accessibilityRole="button" accessibilityLabel={t("pi.copies.side", { n: i + 1 })} accessibilityState={{ selected: on }} onPress={() => setSelected(on ? null : s.key)} ripple={false} scaleOnAndroid style={{ height: 82, minWidth: 64, borderRadius: radius.md, padding: 6, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.primarySubtle : c.bgSecondary, borderWidth: 2, borderColor: on ? c.primary : "transparent" }}>
                    <PaperThumb uri={s.side.uri} width={Math.min(108, Math.round((64 * s.side.width) / s.side.height))} maxHeight={64} aspect={s.side.width / s.side.height} seed={s.key} />
                  </Press>
                );
              })}
              <Press accessibilityRole="button" accessibilityLabel={t("pi.copies.more")} onPress={() => setSheet("add")} style={{ width: 72, height: 82, borderRadius: radius.md, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.borderStrong, alignItems: "center", justifyContent: "center" }}>
                <Icon name="plus" size={24} color={dark} />
              </Press>
            </OptionStrip>
          )
        }
        side={[
          { icon: "print", label: t("common.print"), disabled: sides.length === 0, onPress: () => void run("print", (p, signal) => printPictures(app, name, p, signal)) },
          { icon: "photos", label: t("pi.out.album"), disabled: sides.length === 0, onPress: () => void run("album", (p) => toAlbum(app, p.map((x) => x.uri), name)) },
          { icon: "share", label: t("common.share"), disabled: sides.length === 0, onPress: () => void run("share", (p, signal) => sharePictures(app, name, p, "pdf", signal)) },
        ]}
        main={{ title: t("pi.save.doc"), disabled: sides.length === 0, onPress: () => void run("save", (p, signal) => keepAndOpen(app, { title: !personal && of ? name : `${name} ${isoDate(new Date())}`, type: kindId === "passport" ? "passport" : personal ? "id_card" : (of?.type ?? (kindId === "business" ? "business_card" : "other")), pages: p, source: "camera", sensitive: personal || of?.sensitivity === "sensitive", ...(folder ? { folder } : { folderKey: personal ? ("ids" as const) : ("inbox" as const) }) }, signal)) }}
      />
      <KindSheet
        visible={sheet === "kind"}
        mainland={mainland}
        value={kindId}
        business={givenKind === "business"}
        size={{ w: kind.w, h: kind.h }}
        onClose={() => setSheet(null)}
        onPick={(id) => {
          setKindId(id);
          setOwn(null);
        }}
        onSize={setOwn}
      />
      <AddPictures visible={sheet === "add"} onClose={() => setSheet(null)} onScan={onScan} onAdd={(p) => setExtra((e) => [...e, ...p.map((x) => ({ uri: x.uri, width: x.width, height: x.height }))])} />
      <TextSheet visible={sheet === "text"} title={t("pi.tab.mark")} initial={reason && !COPY_REASONS.includes(reason as never) ? reason : t("pi.mark.own.start")} placeholder={t("pi.mark.own.start")} saveLabel={t("common.done")} onClose={() => setSheet(null)} onSave={(v) => setReason(v.trim())} />
      <CropModal
        photo={cutting?.side ?? null}
        onClose={() => setCutting(null)}
        onDone={(quad) => {
          const x = cutting;
          setCutting(null);
          if (x) void change(x.key, x.side, { quad });
        }}
      />
      <BusyOverlay visible={job.running !== null} art="copies" title={t("pi.making")} cancelLabel={t("common.cancel")} onCancel={job.stop} />
    </>
  );
}

function PlaceDrawing({ sides, paper, arrange, on }: { sides: readonly { w: number; h: number }[]; paper: { w: number; h: number }; arrange: CopyArrange; on: boolean }) {
  const { c } = useTheme();
  const two = sides.length > 1 ? sides.slice(0, 2) : [...sides, ...sides].slice(0, 2);
  const layout = layoutCopyPage({ sides: two.length ? two : [{ w: 85.6, h: 54 }, { w: 85.6, h: 54 }], paper, arrange });
  const k = 46 / paper.h;
  return (
    <Surface style={{ width: paper.w * k, height: paper.h * k, borderRadius: 3, backgroundColor: c.surface, borderWidth: 1, borderColor: on ? c.primary : c.borderStrong }}>
      {(layout.pages[0] ?? []).map((b, i) => (
        <View key={i} style={{ position: "absolute", left: b.x * k - 1, top: b.y * k - 1, width: b.w * k, height: b.h * k, borderRadius: 1.5, backgroundColor: on ? c.accent : c.textTertiary, opacity: on ? 0.78 : 0.5 }} />
      ))}
    </Surface>
  );
}

/** The same small card in colour, grey and as from a copier. */
function LookDrawing({ look }: { look: Look }) {
  const [back, photo, line, accent] = look === "color" ? ["#DDE8FA", "#E9A98C", "#5B7196", "#E5484D"] : look === "gray" ? ["#E6E8EB", "#B4B7BC", "#737880", "#7F848C"] : ["#FFFFFF", "#3A3D42", "#16181D", "#16181D"];
  return (
    <View style={{ width: 62, height: 40, borderRadius: 5, backgroundColor: back, borderWidth: look === "copy" ? 1 : 0, borderColor: "#16181D", padding: 6, flexDirection: "row", gap: 6 }}>
      <View style={{ flex: 1, gap: 4, paddingTop: 1 }}>
        <View style={{ width: 14, height: 5, borderRadius: 2, backgroundColor: accent }} />
        <View style={{ width: 26, height: 3, borderRadius: 1.5, backgroundColor: line }} />
        <View style={{ width: 20, height: 3, borderRadius: 1.5, backgroundColor: line }} />
        <View style={{ width: 24, height: 3, borderRadius: 1.5, backgroundColor: line }} />
      </View>
      <View style={{ width: 17, height: 24, borderRadius: 2.5, backgroundColor: photo }} />
    </View>
  );
}

export const KIND_ICON: Record<CardKindId, IconName> = { id_card: "idCard", health: "medical", driver: "car", vehicle: "car", passport: "passport", residence: "profileCard", household: "family", marriage: "heart", student: "school", property: "home", bank: "card", business: "profileCard", sheet: "doc" };

function KindSheet({ visible, mainland, value, business, size, onClose, onPick, onSize }: { visible: boolean; mainland: boolean; value: CardKindId; /** Only a business card is offered as one. */ business: boolean; size: { w: number; h: number }; onClose: () => void; onPick: (id: CardKindId) => void; onSize: (s: { w: number; h: number }) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const sure = cardKind(value, mainland).sure;
  const [w, setW] = useState("");
  const [h, setH] = useState("");
  const num = (v: string, old: number) => {
    const x = Number(v.replace(",", "."));
    return v.trim() && Number.isFinite(x) && x >= 20 && x <= 420 ? x : old;
  };
  const done = () => {
    if (w || h) onSize({ w: num(w, size.w), h: num(h, size.h) });
    setW("");
    setH("");
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={done} title={t("pi.copies.kind")} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={done} />}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {cardKinds(mainland).filter((k) => business || k.id !== "business").map((k) => {
          const on = k.id === value;
          return (
            <Press ground={on ? "surface" : undefined} key={k.id} accessibilityRole="radio" accessibilityLabel={t(`pi.kind.${k.id}`)} accessibilityState={{ checked: on }} onPress={() => (setW(""), setH(""), onPick(k.id))} style={{ width: "31.5%", minHeight: 74, borderRadius: radius.md, alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: on ? c.primarySubtle : c.bgSecondary, borderWidth: 2, borderColor: on ? c.primary : "transparent", overflow: "hidden" }}>
              <Icon name={KIND_ICON[k.id]} size={24} color={on ? c.primaryText : c.textSecondary} />
              <Txt v="footnote" lines={1} color={on ? c.primaryText : c.text} style={{ fontWeight: on ? "600" : "500" }}>
                {t(`pi.kind.${k.id}`)}
              </Txt>
            </Press>
          );
        })}
      </View>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <TextField label={t("pi.copies.width")} value={w} onChangeText={setW} placeholder={String(size.w)} keyboardType="decimal-pad" />
        </View>
        <View style={{ flex: 1 }}>
          <TextField label={t("pi.copies.height")} value={h} onChangeText={setH} placeholder={String(size.h)} keyboardType="decimal-pad" />
        </View>
      </View>
      {sure ? null : (
        <Txt v="footnote" color={c.textTertiary}>
          {t("pi.copies.measure")}
        </Txt>
      )}
    </Sheet>
  );
}
