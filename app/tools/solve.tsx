/**
 * Help with one exercise: take or type it, frame it, and uncover hints, steps and answer one after the
 * other. Sums are worked out on the phone. `?photo=` comes from the camera; with `?mistake=` it is a
 * question of the notebook, and the explanation is kept there.
 */
import type { AiProblem, PracticeResult, SolveInput, SolveResult } from "@freedomscan/ai";
import { gradeArithmetic, solveArithmetic } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { Image } from "expo-image";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { plainMath } from "../../src/lib/ai/math.ts";
import { LEVELS, levelWord, type Level } from "../../src/lib/study/solution.ts";
import { aiPicture, useAi } from "../../src/native/ai.ts";
import { readPicture } from "../../src/native/docs.ts";
import { addMistake, cutQuestions, questionPicture, updateMistake, type Picture } from "../../src/native/mistakes.ts";
import { pickImages } from "../../src/native/platform.ts";
import { useApp } from "../../src/state/app.tsx";
import { usePref } from "../../src/state/prefs.ts";
import { AiNote, AiOffer, AiProblemCard, AiWorking, problemOf } from "../../src/ui/ai.tsx";
import { Panel, Scene } from "../../src/ui/art.tsx";
import { TextSheet } from "../../src/ui/edit-sheets.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { Surface } from "../../src/ui/ground.tsx";
import { Icon } from "../../src/ui/icons.tsx";
import { Button, Chip, IconButton, Sheet, TextField, TextLink, Txt } from "../../src/ui/kit.tsx";
import { goBack } from "../../src/ui/nav-bar.tsx";
import { openCamera } from "../../src/ui/navigate.ts";
import { Press } from "../../src/ui/press.tsx";
import { SettingToggle } from "../../src/ui/setting-row.tsx";
import { CardHead } from "../../src/ui/study/card-head.tsx";
import { Framing } from "../../src/ui/study/framing.tsx";
import { Exercises, Solution } from "../../src/ui/study/solution.tsx";
import { radius, useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";
import { ToolScreen } from "../../src/ui/tool.tsx";
import { useBack } from "../../src/ui/use-back.ts";

type Question = { id: number; text: string } & ({ kind: "photo"; photo: Picture; box: Box; crop: Picture } | { kind: "text" });
const isLevel = (v: unknown): v is Level => LEVELS.includes(v as Level);

export default function Solve() {
  const { photo: given, mistake: of } = useLocalSearchParams<{ photo?: string; mistake?: string }>();
  const mistake = given ? of : undefined;
  const { t, profile } = useApp();
  const [photo, setPhoto] = useState<string | null>(given ?? null);
  const [box, setBox] = useState<Box | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [typing, setTyping] = useState(false);
  const [hintsFirst] = usePref<boolean>("solve.hints", true);
  const serial = useRef(0);
  const hintsOnly = profile.edition === "cn";

  // Another picture for a screen that is already open.
  const first = useRef(given);
  useEffect(() => {
    if (first.current === given) return;
    first.current = given;
    setBox(null);
    setQuestion(null);
    setPhoto(given ?? null);
  }, [given]);

  const back = question && !mistake ? () => setQuestion(null) : photo && !given ? () => setPhoto(null) : null;
  useBack(back);

  const album = async () => {
    try {
      const [p] = await pickImages(false);
      if (!p) return;
      setBox(null);
      setPhoto(p.uri);
    } catch (e) {
      toastError(t, e);
    }
  };
  const camera = () => {
    if (given) return goBack();
    if (router.canGoBack()) router.back();
    openCamera("mistake");
  };
  const framed = async (picture: Picture, b: Box) => {
    try {
      const [cut] = await cutQuestions(picture.uri, [{ id: "q", box: b }]);
      if (!cut) return;
      setBox(b);
      setQuestion({ id: ++serial.current, kind: "photo", photo: picture, box: b, crop: cut.original, text: "" });
    } catch (e) {
      toastError(t, e);
    }
  };

  // A question of the notebook is cut out already.
  useEffect(() => {
    if (mistake && given) void framed({ uri: given, width: 0, height: 0 }, [0, 0, 1, 1]);
  }, [mistake, given]);

  const typed = (
    <TextSheet
      visible={typing}
      title={t("aix.solve.type")}
      initial=""
      multiline
      placeholder={t("aix.solve.type.ph")}
      saveLabel={hintsFirst || hintsOnly ? t("aix.solve.go") : t("aix.solve.go.full")}
      onClose={() => setTyping(false)}
      onSave={(text) => setQuestion({ id: ++serial.current, kind: "text", text })}
    />
  );
  if (question)
    return (
      <>
        <Answer key={question.id} question={question} mistake={mistake} onBack={mistake ? goBack : () => setQuestion(null)} onNext={() => (question.kind === "text" ? (setQuestion(null), setTyping(true)) : camera())} />
        {typed}
      </>
    );
  if (mistake)
    return (
      <ToolScreen title={t("aix.solve.title")} busy>
        {null}
      </ToolScreen>
    );
  if (photo)
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <Framing uri={photo} initial={box} title={t("aix.solve.title")} action={hintsFirst || hintsOnly ? t("aix.solve.go") : t("aix.solve.go.full")} onBack={back ?? goBack} onAgain={camera} onDone={(p, b) => void framed(p, b)} />
      </>
    );
  return (
    <ToolScreen title={t("aix.solve.title")} bar={<Button kind="hero" icon="camera" title={t("aix.solve.take")} onPress={camera} />}>
      <Panel style={{ overflow: "hidden", alignItems: "center", paddingBottom: 22, gap: 6 }}>
        <Scene name="solve" width={280} style={{ marginTop: 10 }} />
        <Txt v="title" center header>
          {t("aix.solve.start")}
        </Txt>
        <StartNote hintsOnly={hintsOnly} />
      </Panel>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Way icon="photos" label={t("aix.solve.album")} onPress={() => void album()} />
        <Way icon="edit" label={t("aix.solve.type")} onPress={() => setTyping(true)} />
      </View>
      <Press accessibilityRole="button" accessibilityLabel={t("tool2.mistakes")} onPress={() => router.push("/tools/mistakes" as never)} feedback="highlight">
        <Panel style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 58, paddingHorizontal: 16 }}>
          <CardHeadRow />
        </Panel>
      </Press>
      {typed}
    </ToolScreen>
  );
}

function StartNote({ hintsOnly }: { hintsOnly: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <Txt v="callout" color={c.textSecondary} center style={{ paddingHorizontal: 24 }}>
      {t(hintsOnly ? "aix.solve.start.cn" : "aix.solve.start.d")}
    </Txt>
  );
}

function CardHeadRow() {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <>
      <View style={{ flex: 1 }}>
        <CardHead icon="mistakeBook" hue="amber" title={t("tool2.mistakes")} />
      </View>
      <Icon name="chevron" size={18} color={c.textTertiary} />
    </>
  );
}

function Way({ icon, label, onPress }: { icon: "photos" | "edit"; label: string; onPress: () => void }) {
  const { c, shadow } = useTheme();
  return (
    <Press ground="surface" accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ flex: 1, minHeight: 84, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, alignItems: "center", justifyContent: "center", gap: 8 }}>
      <Icon name={icon} size={24} color={c.primary} />
      <Txt v="subhead" weight="600">
        {label}
      </Txt>
    </Press>
  );
}

// The answer --------------------------------------------------------------------------------------

type Run = { state: "waiting" | "busy" | "done" | "stopped" | "none" } | { state: "failed"; problem: AiProblem | null };

function Answer({ question, mistake, onBack, onNext }: { question: Question; /** The question of the notebook this is. */ mistake?: string; onBack: () => void; onNext: () => void }) {
  const app = useApp();
  const { t, locale } = app;
  const { c } = useTheme();
  const ai = useAi();
  const hintsOnly = !ai.features.solve;
  const [hintsFirst, setHintsFirst] = usePref<boolean>("solve.hints", true);
  const [level, setLevel] = usePref<Level>("solve.level", "", isLevel);
  const [options, setOptions] = useState(false);
  const [text, setText] = useState(question.text);
  const [run, setRun] = useState<Run>({ state: "waiting" });
  const [result, setResult] = useState<SolveResult | null>(null);
  const [again, setAgain] = useState(0);
  const [practice, setPractice] = useState<{ result: PracticeResult | null; busy: boolean; problem?: AiProblem | null } | null>(null);
  const [saved, setSaved] = useState<"no" | "busy" | "yes">("no");
  const [handing, setHanding] = useState(false);
  const alive = useRef(true);
  const picture = useRef<Promise<Awaited<ReturnType<typeof aiPicture>>> | null>(null);

  const sum = solveArithmetic(text, { locale });
  const input = async (words: string): Promise<SolveInput> => ({
    ...(question.kind === "photo" ? { images: [await (picture.current ??= aiPicture(question.crop.uri))] } : {}),
    ...(words ? { text: words } : {}),
    ...(level ? { level: levelWord(level, locale) } : {}),
    detail: hintsOnly ? "hints" : hintsFirst ? "teach" : "steps",
  });

  const solve = async (words: string, extra: Partial<SolveInput> = {}) => {
    setRun({ state: "busy" });
    let got: SolveResult | null = null;
    try {
      const r = await ai.run("solve", { ...(await input(words)), ...extra }, { onPartial: (p) => p.steps.length > 0 && ((got = p), setResult(p)) });
      if (!alive.current) return;
      if (r) setResult(r);
      setRun({ state: r ? "done" : got ? "stopped" : "none" });
    } catch (e) {
      if (alive.current) setRun({ state: "failed", problem: problemOf(e, t) });
    }
  };

  // First what the phone can do, then the AI: it starts by itself, the question was framed for it.
  useEffect(() => {
    alive.current = true;
    void (async () => {
      let words = question.text;
      if (question.kind === "photo") {
        const read = await readPicture(question.crop.uri).catch(() => null);
        if (!alive.current) return;
        words = read?.text.trim() ?? "";
        setText(words);
      }
      if (ai.account) await solve(words);
      else setRun({ state: "none" });
    })();
    return () => {
      alive.current = false;
    };
  }, []);

  const explain = () => {
    const before = (result?.steps ?? []).map((s) => [s.title, s.text].filter(Boolean).join("\n")).join("\n\n");
    setAgain(again + 1);
    void solve(text, { again: before, detail: hintsOnly ? "hints" : "steps" });
  };
  const similar = async () => {
    if (!result) return;
    setPractice({ result: null, busy: true });
    try {
      const r = await ai.run("practice", { question: result.question || text, subject: result.subject, knowledgePoints: result.knowledgePoints, ...(level ? { level: levelWord(level, locale) } : {}) }, { onPartial: (p) => setPractice({ result: p, busy: true }) });
      if (alive.current) setPractice((p) => ({ result: r ?? p?.result ?? null, busy: false }));
    } catch (e) {
      if (alive.current) setPractice({ result: null, busy: false, problem: problemOf(e, t) });
    }
  };
  const save = async () => {
    setSaved("busy");
    try {
      const steps = result?.steps ?? [];
      const about = {
        subject: result?.subject || (sum ? "math" : ""),
        points: result?.knowledgePoints ?? [],
        question: result?.question || text,
        answer: result?.answer || (sum && !hintsOnly ? sum.answer : ""),
        explanation: steps.map((s) => (s.title ? `**${s.title}** ${s.text}` : s.text)).join("\n\n"),
      };
      if (mistake) {
        const { answer, explanation, points } = about;
        await updateMistake(app, mistake, { ...(answer ? { answer } : {}), ...(explanation ? { explanation } : {}), ...(points.length ? { points } : {}), ...(about.question ? { question: about.question } : {}), ...(about.subject ? { subject: about.subject } : {}) });
        toast(t("aix.solve.kept"), { tone: "success" });
        return onBack();
      }
      if (question.kind === "photo") {
        const [cut] = await cutQuestions(question.photo.uri, [{ id: "q", box: question.box }], { clean: true });
        await addMistake(app, { ...about, original: cut!.original, clean: cut!.clean });
      } else await addMistake(app, { ...about, original: await questionPicture(plainMath(question.text)) });
      setSaved("yes");
      toast(t("aix.solve.saved"), { tone: "success", action: { label: t("common.open"), onPress: () => router.push("/tools/mistakes" as never) } });
    } catch (e) {
      setSaved("no");
      toastError(t, e);
    }
  };
  const handOff = async () => {
    setHanding(true);
    try {
      await ai.handOff("solve", await input(text));
    } catch (e) {
      toastError(t, e);
    } finally {
      if (alive.current) setHanding(false);
    }
  };

  const covered = hintsOnly || hintsFirst;
  const usable = result !== null && result.status === "solved";
  const bad = result !== null && !usable && run.state === "done";
  return (
    <ToolScreen
      title={t("aix.solve.title")}
      gap={14}
      onBack={onBack}
      actions={<IconButton size={44} icon="settings" label={t("aix.solve.opt")} onPress={() => setOptions(true)} />}
      bar={
        mistake ? (
          usable && run.state !== "busy" ? <Button kind="hero" icon="mistakeBook" title={t("aix.solve.keep")} loading={saved === "busy"} onPress={() => void save()} /> : null
        ) : (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="secondary" icon={saved === "yes" ? "check" : "mistakeBook"} title={t(saved === "yes" ? "aix.solve.in" : "aix.solve.save")} loading={saved === "busy"} disabled={saved === "yes" || bad} onPress={() => void save()} style={{ flex: 1 }} />
            <Button kind="hero" icon={question.kind === "text" ? "edit" : "camera"} title={t(question.kind === "text" ? "aix.solve.next.type" : "aix.solve.next")} onPress={onNext} style={{ flex: 1 }} />
          </View>
        )
      }
    >
      {question.kind === "photo" ? <Cut crop={question.crop} onPress={mistake ? undefined : onBack} /> : <Typed text={question.text} onPress={onBack} />}
      {sum ? <Sum question={sum.question} answer={sum.answer} covered={covered} never={hintsOnly} /> : null}
      {usable ? <Solution key={again} result={result} arriving={run.state === "busy"} hintsFirst={covered && again === 0} hintsOnly={hintsOnly} /> : null}
      {bad ? (
        <Panel style={{ padding: 16, gap: 12 }}>
          <CardHead icon="retake" hue="coral" title={result.retake?.message ?? t("aix.solve.none")} />
          {question.kind === "photo" && !mistake ? <Button size="sm" kind="tonal" title={t("aix.solve.reframe")} onPress={onBack} /> : null}
        </Panel>
      ) : null}
      {run.state === "busy" || run.state === "waiting" ? <AiWorking text={t(again > 0 ? "aix.solve.again.busy" : "aix.solve.reading")} onStop={ai.stop} /> : null}
      {run.state === "failed" && run.problem ? <AiProblemCard problem={run.problem} onRetry={() => void solve(text)} /> : null}
      {run.state === "none" || (run.state === "failed" && !usable) ? (
        ai.account && run.state === "none" ? (
          <Button kind="secondary" icon="sparkle" title={t(covered ? "aix.solve.go" : "aix.solve.go.full")} onPress={() => void solve(text)} />
        ) : (
          <AiOffer title={t("aix.solve.offer")} text={t(hintsOnly ? "aix.solve.offer.cn" : "aix.solve.offer.d")} onHandOff={() => void handOff()} handing={handing} />
        )
      ) : null}
      {usable && (run.state === "done" || run.state === "stopped") ? (
        <>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button size="sm" kind="tonal" icon="retake" title={t("aix.solve.again")} onPress={explain} style={{ flex: 1 }} />
            <Button size="sm" kind="tonal" icon="plus" title={t("aix.solve.similar")} disabled={practice !== null && !practice.problem} onPress={() => void similar()} style={{ flex: 1 }} />
          </View>
          {practice?.result && practice.result.exercises.length > 0 ? <Exercises result={practice.result} /> : null}
          {practice?.busy ? <AiWorking text={t("aix.solve.similar.busy")} onStop={ai.stop} /> : null}
          {practice?.problem ? <AiProblemCard problem={practice.problem} onRetry={() => void similar()} /> : null}
          {result.others.length > 0 && !mistake ? (
            <Panel style={{ paddingVertical: 14, gap: 4 }}>
              <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 16 }}>
                {t("aix.solve.others")}
              </Txt>
              {result.others.slice(0, 6).map((o, i) => (
                <Press key={i} accessibilityRole="button" feedback="highlight" onPress={() => (setAgain(again + 1), setResult(null), setPractice(null), setSaved("no"), void solve(text, { which: [o.number, o.text].filter(Boolean).join(". ") }))} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16 }}>
                  <Txt v="callout" lines={2} style={{ flex: 1 }}>
                    {plainMath([o.number, o.text].filter(Boolean).join(". "))}
                  </Txt>
                  <Icon name="chevron" size={18} color={c.textTertiary} />
                </Press>
              ))}
            </Panel>
          ) : null}
          <AiNote />
        </>
      ) : null}
      <Sheet visible={options} onClose={() => setOptions(false)} title={t("aix.solve.opt")} closeLabel={t("common.close")}>
        <View style={{ gap: 20, paddingBottom: 8 }}>
          {hintsOnly ? null : (
            <Panel>
              <SettingToggle icon="idea" hue="amber" label={t("aix.solve.opt.hints")} desc={t("aix.solve.opt.hints.d")} value={hintsFirst} onChange={setHintsFirst} />
            </Panel>
          )}
          <View style={{ gap: 10 }}>
            <Txt v="subhead" weight="600">
              {t("aix.level")}
            </Txt>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {LEVELS.map((l) => (
                <Chip key={l || "any"} label={t(l ? `aix.level.${l}` : "aix.level.any")} selected={level === l} onPress={() => setLevel(l)} />
              ))}
            </View>
          </View>
        </View>
      </Sheet>
    </ToolScreen>
  );
}

/** The framed question; a tap goes back to the frame. */
function Cut({ crop, onPress }: { crop: Picture; onPress?: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const picture = <Image source={{ uri: crop.uri }} style={{ width: "100%", aspectRatio: Math.max(1.35, crop.width / crop.height) }} contentFit="contain" transition={120} accessibilityLabel={t("aix.mis.side.question")} />;
  // A question out of the notebook is cut to its ink.
  if (!onPress) return <Surface style={{ borderRadius: radius.card, backgroundColor: c.paper, boxShadow: shadow.sm, overflow: "hidden", padding: 14 }}>{picture}</Surface>;
  return (
    <Press ground="surface" accessibilityRole="imagebutton" accessibilityLabel={t("aix.solve.reframe")} onPress={onPress} scaleOnAndroid style={{ borderRadius: radius.card, backgroundColor: c.paper, boxShadow: shadow.sm, overflow: "hidden" }}>
      {picture}
      <Surface style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 42, backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }}>
        <Icon name="crop" size={16} color={c.textSecondary} />
        <Txt v="footnote" color={c.textSecondary} weight="600">
          {t("aix.solve.reframe")}
        </Txt>
      </Surface>
    </Press>
  );
}

function Typed({ text, onPress }: { text: string; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={text} accessibilityHint={t("common.edit")} onPress={onPress}>
      <Panel style={{ padding: 18, flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
        <Txt v="title" style={{ flex: 1 }}>
          {text}
        </Txt>
        <Icon name="edit" size={18} color={c.textTertiary} />
      </Panel>
    </Press>
  );
}

/** A sum the phone can do itself. With hints first the pupil tries, and the phone checks. */
function Sum({ question, answer, covered, never }: { question: string; answer: string; covered: boolean; /** The answer is never shown (mainland edition): only checked. */ never: boolean }) {
  const { t, locale } = useApp();
  const { c } = useTheme();
  const [mine, setMine] = useState("");
  const [open, setOpen] = useState(!covered);
  const [verdict, setVerdict] = useState<"right" | "wrong" | null>(null);
  const check = () => {
    if (!mine.trim()) return;
    const [item] = gradeArithmetic(`${question.replace(/[=＝]\s*$/, "")} = ${mine.trim()}`, { locale }).items;
    setVerdict(item?.verdict === "right" ? "right" : "wrong");
  };
  return (
    <Panel style={{ padding: 16, gap: 14 }}>
      <CardHead icon="calculator" hue="cobalt" title={open ? t("aix.solve.local") : t("aix.solve.mine")} />
      {open ? (
        <Txt v="largeTitle" selectable tabular>
          {`${question.replace(/[=＝]\s*$/, "").trim()} = `}
          <Txt v="largeTitle" color={c.primaryText}>
            {answer}
          </Txt>
        </Txt>
      ) : (
        <>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <TextField value={mine} onChangeText={(v) => (setMine(v), setVerdict(null))} accessibilityLabel={t("aix.solve.mine")} returnKeyType="done" onSubmitEditing={check} autoCorrect={false} autoCapitalize="none" />
            </View>
            <Button size="md" kind="tonal" title={t("aix.solve.check")} disabled={!mine.trim()} onPress={check} />
          </View>
          {verdict ? (
            <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Icon name={verdict === "right" ? "checkCircle" : "retake"} size={20} color={verdict === "right" ? c.success : c.warning} />
              <Txt v="callout" weight="600" color={verdict === "right" ? c.success : c.warning}>
                {t(verdict === "right" ? "aix.solve.right" : "aix.solve.wrong")}
              </Txt>
            </View>
          ) : null}
          {never ? null : <TextLink label={t("aix.solve.answer.show")} onPress={() => setOpen(true)} />}
        </>
      )}
    </Panel>
  );
}
