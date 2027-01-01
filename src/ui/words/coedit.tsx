/**
 * 協改: tap what shall change on the page, or say it in a sentence. Names, dates and amounts are found by
 * the phone, and a new value goes to every place in the way that place is written. Nothing is changed
 * before all places were seen.
 */
import type { AiProblem } from "@freedomscan/ai";
import { applyEditsToPages, coeditByRules, type TextEdit } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { hue } from "@freedomscan/ui/tokens";
import * as Haptics from "expo-haptics";
import { useCallback, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { lineNow, valueId, wanted, withChange, without, type Change } from "../../lib/words/changes.ts";
import { lineAt, spotsOf } from "../../lib/words/plan.ts";
import { valuesOf, type DocValue, type ValueKind } from "../../lib/words/values.ts";
import { source, useAi } from "../../native/ai.ts";
import type { PageState } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import { useDocText, type PageText } from "../../state/doc-text.ts";
import { usePageUri, type OpenDocument } from "../../state/docs.ts";
import { AiOffer, AiProblemCard, AiWorking, CardRow, problemOf } from "../ai.tsx";
import { HueTile } from "../art.tsx";
import { ask } from "../ask.tsx";
import { Composer } from "../composer.tsx";
import { Surface } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { NoText } from "../read/no-text.tsx";
import { Button, Chip, ChipRow, Sheet, Txt } from "../kit.tsx";
import { goBack, NavBar } from "../nav-bar.tsx";
import { StagePill } from "../pictures/studio.tsx";
import { Press } from "../press.tsx";
import { BusyOverlay } from "../progress.tsx";
import { alpha, pageInset, radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { useBack } from "../use-back.ts";
import { ZoomPager, ZoomPaper } from "../zoom.tsx";
import { Applied } from "./applied.tsx";
import { ChangeList } from "./change-list.tsx";
import { ChangeSheet, VALUE_LOOK, type Decided, type Target } from "./change-sheet.tsx";
import { useWriting } from "./writing.ts";

interface Spot {
  box: Box;
  value: DocValue;
  place: number;
}
const MOST = 12;

export function Coedit({ open }: { open: OpenDocument }) {
  const { doc, state } = open;
  const { t, i18n, locale, region } = useApp();
  const { c } = useTheme();
  const ai = useAi();
  const text = useDocText(doc.id, state);
  const writing = useWriting(open, text.pages);
  const written = useMemo(() => text.pages.filter((p) => p.text.trim()), [text.pages]);
  // While a long document is still being read, the first pages can be worked on already.
  const ready = text.reading ? written.length - (written.length % 4) : written.length;
  const core = useMemo(() => written.slice(0, ready).map((p) => p.core), [written, ready]);
  const [most, setMost] = useState(MOST);
  const groups = useMemo(() => valuesOf(core, doc.meta.fields, { locale, region, most }), [core, doc.meta.fields, locale, region, most]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [target, setTarget] = useState<Target | null>(null);
  const [kind, setKind] = useState<ValueKind | null>(null);
  const [checking, setChecking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [arriving, setArriving] = useState<readonly TextEdit[]>([]);
  const [trouble, setTrouble] = useState<{ wish: string; problem: AiProblem } | null>(null);
  const [needs, setNeeds] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [at, setAt] = useState(0);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const serial = useRef(0);

  // Where things stand on the pages ----------------------------------------------------------------
  const spots = useMemo(() => {
    const by = new Map<number, Spot[]>();
    for (const p of written) {
      const layout = p.ocr?.layout;
      const here = groups.flatMap((g) => g.values.flatMap((value) => value.found.flatMap((f, place) => (f.page === p.page ? [{ id: `${g.kind}|${value.value}|${place}`, start: f.start, end: f.end, value, place, box: f.box }] : []))));
      const boxes = layout ? spotsOf(layout, here) : [];
      by.set(p.page, here.flatMap((h) => {
        const own = boxes.filter((b) => b.id === h.id).map((b) => b.box);
        return (own.length > 0 ? own : h.box ? [h.box] : []).map((box) => ({ box, value: h.value, place: h.place }));
      }));
    }
    return by;
  }, [written, groups]);
  const todo = useMemo(() => wanted(changes), [changes]);
  const marked = useMemo(() => {
    const by = new Map<number, Box[]>();
    for (const p of written) {
      const mine = [...todo, ...arriving].filter((e) => e.page === p.page).map((e, i) => ({ ...e, id: String(i) }));
      if (mine.length > 0) by.set(p.page, p.ocr?.layout ? spotsOf(p.ocr.layout, mine).map((s) => s.box) : mine.flatMap((e) => (e.box ? [e.box] : [])));
    }
    return by;
  }, [written, todo, arriving]);

  const tapped = (p: PageText, x: number, y: number) => {
    const near = (b: Box): boolean => x >= b[0] - 0.012 && x <= b[2] + 0.012 && y >= b[1] - 0.006 && y <= b[3] + 0.006;
    const hit = (spots.get(p.page) ?? []).filter((s) => near(s.box)).sort((a, b) => a.box[2] - a.box[0] - (b.box[2] - b.box[0]))[0];
    const line = hit ? null : p.ocr?.layout ? lineAt(p.ocr.layout, x, y) : null;
    if (!hit && !line) return;
    void Haptics.selectionAsync().catch(() => undefined);
    setTouched(true);
    setTarget(hit ? { type: "value", value: hit.value, place: hit.place } : { type: "line", page: p.page, line: line! });
  };

  // Changes ----------------------------------------------------------------------------------------
  const idOf = (x: Target): string => (x.type === "value" ? valueId(x.value) : `line|${x.page}|${x.line.start}`);
  const known = target ? changes.find((x) => x.id === idOf(target)) : undefined;
  const now = !target ? null : target.type === "value" ? (known?.raw ?? null) : lineNow(changes, target.page, target.line);
  const set = (d: Decided) => {
    if (!target) return;
    const first = d.edits[0];
    setChanges((list) => withChange(list, { id: idOf(target), kind: target.type === "value" ? target.value.kind : "line", from: target.type === "value" ? target.value.text : (first?.before ?? ""), to: target.type === "value" ? d.to : (first?.after ?? ""), raw: d.raw, edits: d.edits }));
    setTarget(null);
  };
  const add = (wish: string, edits: TextEdit[], o: { note?: string; ai?: boolean }) => {
    if (edits.length === 0) return toast(o.note ?? t("aix.co.none"), { tone: "warning" });
    setChanges((list) => withChange(list, { id: `wish|${++serial.current}`, kind: "wish", from: wish, to: null, edits, ...o }));
    setTouched(true);
    setChecking(true);
  };
  const say = async (wish: string) => {
    setTrouble(null);
    const r = coeditByRules(core, wish, { locale, region });
    if (r) return add(wish, r.edits, { note: r.note });
    if (!ai.account) return setNeeds(wish);
    setAsking(true);
    try {
      const made = await ai.run("coedit", { pages: core, instruction: wish, sources: [source(doc)] }, { onPartial: (p) => setArriving(p.edits) });
      if (made) add(wish, made.edits, { note: made.note, ai: true });
    } catch (e) {
      const problem = problemOf(e, t);
      if (problem) setTrouble({ wish, problem });
    } finally {
      setAsking(false);
      setArriving([]);
    }
  };

  // Leaving ----------------------------------------------------------------------------------------
  const leave = useCallback(() => {
    if (changes.length === 0) return goBack();
    ask(t("aix.co.leave"), undefined, [
      { text: t("aix.co.leave.stay"), style: "cancel" },
      { text: t("aix.co.leave.go"), style: "destructive", onPress: goBack },
    ]);
  }, [changes.length, t]);
  useBack(writing.result ? null : checking ? () => setChecking(false) : changes.length > 0 ? leave : null);

  const title = t("tool2.coedit");
  if (writing.result) {
    return (
      <>
        <NavBar title={title} subtitle={doc.title} />
        <Applied open={open} writing={writing} text={() => applyEditsToPages(written, todo).map((p) => p.text).join("\n\n")} />
      </>
    );
  }
  if (!text.reading && !text.hasText) {
    return (
      <>
        <NavBar title={title} subtitle={doc.title} />
        <NoText text={text} compact={false} />
      </>
    );
  }
  const overlay = <BusyOverlay visible={writing.progress !== null} art="coedit" title={t("aix.wd.working")} detail={writing.progress ? t("aix.page", { page: writing.progress.page }) : undefined} value={writing.progress?.fraction ?? null} cancelLabel={t("common.cancel")} onCancel={writing.cancel} />;
  if (checking && changes.length > 0) {
    return (
      <>
        <ChangeList open={open} texts={written} changes={changes} onChange={setChanges} onBack={() => setChecking(false)} onApply={() => void writing.write(todo)} />
        {overlay}
      </>
    );
  }
  const index = Math.min(at, state.pages.length - 1);
  const shown = groups.find((g) => g.kind === kind);
  return (
    <>
      <NavBar title={title} subtitle={text.reading ? t("aix.ask.reading", { done: text.pages.length, total: text.total }) : state.pages.length > 1 ? `${doc.title} · ${t("common.pageOf", { page: index + 1, total: state.pages.length })}` : doc.title} busy={text.reading} onBack={leave} />
      <View style={{ flex: 1, overflow: "hidden" }} onLayout={(e) => setRoom({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}>
        {room.w > 0 ? (
          <ZoomPager
            items={state.pages}
            index={index}
            onIndex={setAt}
            width={room.w}
            height={room.h}
            render={(p, i, more) => {
              const mine = written.find((x) => x.key === p.key);
              return <PageView docId={doc.id} page={p} width={room.w} height={room.h} active={more.active} onZoomed={more.onZoomed} spots={spots.get(i + 1) ?? []} changed={marked.get(i + 1) ?? []} onTapAt={(x, y) => mine && tapped(mine, x, y)} label={t("common.pageOf", { page: i + 1, total: state.pages.length })} />;
            }}
          />
        ) : null}
        {!touched && changes.length === 0 && groups.length > 0 ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 10, alignItems: "center" }}>
            <StagePill text={t("aix.co.hint")} />
          </View>
        ) : null}
      </View>
      <Composer placeholder={t("aix.co.eg")} busy={asking} disabled={core.length === 0} onSend={(s) => void say(s)} onStop={ai.stop}>
        {trouble ? (
          <View style={{ paddingHorizontal: pageInset }}>
            <AiProblemCard problem={trouble.problem} onRetry={() => void say(trouble.wish)} />
          </View>
        ) : null}
        {asking ? (
          <AiWorking flat text={t("aix.co.asking")} onStop={ai.stop} />
        ) : changes.length > 0 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: pageInset }}>
            <Press accessibilityRole="button" onPress={() => setChecking(true)} style={{ flex: 1, minHeight: 44, justifyContent: "center" }}>
              <Txt v="subhead" weight="600" lines={1}>
                {t("aix.co.changes", { count: changes.length })}
              </Txt>
              <Txt v="footnote" color={c.textSecondary} lines={1}>
                {changes.map((x) => x.to ?? x.from).join(i18n.locale.startsWith("zh") ? "、" : ", ")}
              </Txt>
            </Press>
            <Button size="md" title={t("aix.co.look", { count: todo.length })} onPress={() => setChecking(true)} />
          </View>
        ) : null}
        {groups.length > 0 && !asking ? (
          <View style={{ paddingHorizontal: pageInset }}>
            <ChipRow scroll>
              {groups.map((g) => (
                <Chip key={g.kind} icon={VALUE_LOOK[g.kind].icon} label={`${t(`aix.co.kind.${g.kind}`)} ${i18n.number(g.values.length + g.more)}`} onPress={() => setKind(g.kind)} />
              ))}
            </ChipRow>
          </View>
        ) : null}
      </Composer>

      <Sheet visible={shown !== undefined && target === null} onClose={() => setKind(null)} title={kind ? t(`aix.co.kind.${kind}`) : ""} closeLabel={t("common.close")} background={c.bg}>
        <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, overflow: "hidden" }}>
          {shown?.values.map((v, i) => {
            const done = changes.find((x) => x.id === valueId(v));
            return (
              <CardRow
                key={v.value}
                first={i === 0}
                label={`${v.text}, ${t("aix.co.places", { count: v.found.length })}`}
                onPress={() => {
                  setKind(null);
                  setAt((v.found[0]?.page ?? 1) - 1);
                  setTarget({ type: "value", value: v });
                }}
              >
                <HueTile icon={VALUE_LOOK[v.kind].icon} hue={VALUE_LOOK[v.kind].hue} size={32} />
                <View style={{ flex: 1 }}>
                  <Txt v="body" lines={2}>
                    {v.text}
                  </Txt>
                  {done ? (
                    <Txt v="footnote" color={c.success} weight="600" lines={1}>
                      {`→ ${done.to ?? ""}`}
                    </Txt>
                  ) : null}
                </View>
                <Txt v="footnote" color={c.textSecondary} tabular>
                  {t("aix.co.places", { count: v.found.length })}
                </Txt>
                <Icon name="chevron" size={18} color={c.textTertiary} />
              </CardRow>
            );
          })}
        </Surface>
        {shown && shown.more > 0 ? <Button kind="text" title={t("aix.co.more", { count: shown.more })} onPress={() => setMost(200)} /> : null}
      </Sheet>
      <ChangeSheet target={target} pages={core} before={now} onSet={set} onClear={known ? () => (setChanges((list) => without(list, known.id)), setTarget(null)) : undefined} onClose={() => setTarget(null)} />
      <Sheet visible={needs !== null} onClose={() => setNeeds(null)} title={t("aix.co.needs")} closeLabel={t("common.close")}>
        <View style={{ gap: 14 }}>
          <Txt v="body" color={c.textSecondary}>
            {needs ?? ""}
          </Txt>
          <AiOffer
            title={t("aix.co.offer")}
            text={t("aix.co.offer.d")}
            onHandOff={() => ai.handOff("coedit", { pages: core, instruction: needs ?? "", sources: [source(doc)] })}
            onAnswer={async () => {
              const r = await ai.answer("coedit", { pages: core, instruction: needs ?? "" });
              if (!r) return false;
              setNeeds(null);
              add(needs ?? "", r.edits, { ai: true });
              return true;
            }}
          />
        </View>
      </Sheet>
    </>
  );
}

function PageView({ docId, page, width, height, active, onZoomed, spots, changed, onTapAt, label }: { docId: string; page: PageState; width: number; height: number; active: boolean; onZoomed: (z: boolean) => void; spots: readonly Spot[]; changed: readonly Box[]; onTapAt: (x: number, y: number) => void; label: string }) {
  const { c } = useTheme();
  const uri = usePageUri(docId, page, "image");
  return (
    <ZoomPaper
      uri={uri}
      aspect={page.width / Math.max(1, page.height)}
      width={width}
      height={height}
      pad={{ top: 8, bottom: 14, left: 14, right: 14 }}
      seed={page.key}
      onZoomed={onZoomed}
      resetKey={active}
      onTapAt={onTapAt}
      accessibilityLabel={label}
      overlay={({ w, h }) => (
        <>
          {spots.map((s, i) => (
            <Mark key={i} box={s.box} w={w} h={h} color={hue[VALUE_LOOK[s.value.kind].hue].main} />
          ))}
          {changed.map((box, i) => (
            <Mark key={`c${i}`} box={box} w={w} h={h} color={c.success} strong />
          ))}
        </>
      )}
    />
  );
}

/** The page stays light in dark mode, so these colours are the same in both. */
function Mark({ box, w, h, color, strong }: { box: Box; w: number; h: number; color: string; strong?: boolean }) {
  const pad = 1.5;
  return <View pointerEvents="none" style={{ position: "absolute", left: box[0] * w - pad, top: box[1] * h - pad, width: (box[2] - box[0]) * w + 2 * pad, height: (box[3] - box[1]) * h + 2 * pad, borderRadius: 2.5, backgroundColor: alpha(color, strong ? 0.34 : 0.17), borderBottomWidth: strong ? 2 : 1, borderBottomColor: color }} />;
}
