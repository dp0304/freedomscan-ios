/** What the user's AI says about the places: in plain words, how much each of them weighs, what to do next. */
import type { AiInputs, AiProblem, ExplainTamperingResult } from "@freedomscan/ai";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { findingsOf, markOf, type FileNote, type Level, type Spot } from "../../lib/tamper/report.ts";
import { aiPicture, source, useAi } from "../../native/ai.ts";
import { keepBeside, readBeside } from "../../native/beside.ts";
import { docs } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import type { OpenDocument } from "../../state/docs.ts";
import { AiNote, AiOffer, AiProblemCard, AiWorking, problemOf } from "../ai.tsx";
import { toastError } from "../errors.ts";
import { Icon } from "../icons.tsx";
import { Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";
import type { Shown } from "./findings.tsx";
import { Badge, spotColor } from "./spots.tsx";

type Answer = Partial<ExplainTamperingResult>;
interface Kept {
  mark: string;
  answer: ExplainTamperingResult;
}
/** Pictures of pages that go along: more say no more about the same places. */
const MOST = 4;

export interface Explanation {
  answer: Answer | null;
  /** The finished sentence about a place. */
  about: (s: Spot) => ExplainTamperingResult["points"][number] | undefined;
  busy: boolean;
  problem: AiProblem | null;
  connected: boolean;
  ask: () => Promise<void>;
  stop: () => void;
  handOff: () => Promise<void>;
}

const same = (a: readonly number[] | undefined, b: readonly number[]): boolean => a !== undefined && a.every((v, i) => Math.abs(v - b[i]!) < 0.002);

export function useExplanation({ doc, state }: OpenDocument, spots: readonly Spot[], notes: readonly FileNote[], level: Level, at: number, shown: Shown): Explanation {
  const { t } = useApp();
  const ai = useAi();
  const findings = findingsOf(spots, notes);
  const mark = markOf(findings);
  const [kept, setKept] = useState<Kept | null>(null);
  const [partial, setPartial] = useState<Answer | null>(null);
  const [problem, setProblem] = useState<AiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const stopper = useRef<AbortController | null>(null);
  useEffect(() => {
    let alive = true;
    void readBeside<Kept>("tamper", doc.id).then((k) => alive && k && setKept((now) => now ?? k));
    return () => {
      alive = false;
      stopper.current?.abort();
    };
  }, [doc.id]);

  const input = async (signal?: AbortSignal): Promise<AiInputs["explainTampering"]> => {
    // The pages with something on them; without any, the one that is open.
    const keys = [...new Set(spots.map((s) => s.key))].slice(0, MOST);
    const pages = (keys.length > 0 ? keys : [state.pages[at]!.key]).map((key) => ({ key, page: state.pages.findIndex((p) => p.key === key) + 1 }));
    const images = [];
    for (const p of pages) {
      const uri = shown.report(p.key)?.shown?.uri ?? (await docs.ensurePageImage(doc.id, p.key)).uri;
      images.push(await aiPicture(uri, p.page, signal));
    }
    return { findings, level, images, sources: [source(doc)] };
  };
  const answer = partial ?? (kept?.mark === mark ? kept.answer : null);
  return {
    answer,
    about: (s) => (busy ? undefined : answer?.points?.find((p) => p.page === s.page && same(p.box, s.box))),
    busy,
    problem,
    connected: ai.account !== null,
    async ask() {
      const stop = new AbortController();
      stopper.current = stop;
      setBusy(true);
      setProblem(null);
      setPartial({});
      try {
        const r = await ai.run("explainTampering", await input(stop.signal), { signal: stop.signal, onPartial: setPartial });
        if (r) {
          const next = { mark, answer: { summary: r.summary, points: r.points, advice: r.advice } };
          setKept(next);
          keepBeside("tamper", doc.id, next);
        }
      } catch (e) {
        if (!stop.signal.aborted) setProblem(problemOf(e, t));
      } finally {
        setPartial(null);
        setBusy(false);
      }
    },
    stop: () => stopper.current?.abort(),
    async handOff() {
      try {
        await ai.handOff("explainTampering", await input());
      } catch (e) {
        toastError(t, e);
      }
    },
  };
}

export function ExplainSheet({ visible, by, spots, onSpot, onClose }: { visible: boolean; by: Explanation; spots: readonly Spot[]; onSpot: (n: number) => void; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [handing, setHanding] = useState(false);
  const { answer: a, busy, problem } = by;
  const spotOf = (p: ExplainTamperingResult["points"][number]) => (p.box ? spots.find((s) => s.page === p.page && same(p.box, s.box)) : undefined);
  return (
    <Sheet visible={visible} onClose={onClose} title={t("tm.ai")} closeLabel={t("common.close")}>
      <View style={{ gap: 18, paddingBottom: 8 }}>
        {problem ? <AiProblemCard problem={problem} onRetry={() => void by.ask()} /> : null}
        {a?.summary ? (
          <Txt v="body" weight="600" selectable style={{ fontSize: 17, lineHeight: 27 }}>
            {a.summary}
          </Txt>
        ) : null}
        {a?.points?.length ? (
          <View style={{ gap: 14 }}>
            {a.points.map((p, i) => {
              const s = spotOf(p);
              return (
                <Press key={i} accessibilityRole={s ? "button" : undefined} accessibilityLabel={p.text} disabled={!s} onPress={s ? () => onSpot(s.n) : undefined} feedback="highlight" style={{ flexDirection: "row", gap: 12, borderRadius: radius.md, marginHorizontal: -8, paddingHorizontal: 8, paddingVertical: 4 }}>
                  <View style={{ width: 24, alignItems: "center", paddingTop: 1 }}>{s ? <Badge n={s.n} color={spotColor(s)} /> : <Icon name={p.code ? "doc" : "eye"} size={20} color={c.textTertiary} />}</View>
                  <View style={{ flex: 1, gap: 2 }}>
                    {!s && !p.code ? (
                      <Txt v="footnote" color={c.textTertiary}>
                        {t("tm.ai.seen")}
                      </Txt>
                    ) : null}
                    <Txt v="callout" weight={p.weight === "strong" ? "500" : "400"}>
                      {p.text}
                    </Txt>
                  </View>
                </Press>
              );
            })}
          </View>
        ) : null}
        {a?.advice?.length ? (
          <View style={{ gap: 8 }}>
            <Txt v="subhead" weight="600">
              {t("tm.ai.advice")}
            </Txt>
            {a.advice.map((x, i) => (
              <View key={i} style={{ flexDirection: "row", gap: 11 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.primary, marginTop: 9 }} />
                <Txt v="callout" selectable style={{ flex: 1 }}>
                  {x}
                </Txt>
              </View>
            ))}
          </View>
        ) : null}
        {busy ? <AiWorking flat text={t("tm.ai.busy")} onStop={by.stop} /> : a?.summary ? <AiNote /> : null}
        {!by.connected && !a ? (
          <AiOffer
            title={t("tm.ai.offer")}
            text={t("tm.ai.offer.d")}
            handing={handing}
            onHandOff={async () => {
              setHanding(true);
              await by.handOff();
              setHanding(false);
            }}
          />
        ) : null}
      </View>
    </Sheet>
  );
}
