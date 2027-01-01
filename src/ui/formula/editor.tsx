/**
 * Correcting a formula: how it stands on the paper and right below it what it looks like now, its LaTeX
 * at the bottom with the signs a phone keyboard doesn't have. While something is half typed the last
 * good version stays.
 */
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { insertSign, nextGap, SIGNS, tidyTex, type Typed } from "../../lib/formula/latex.ts";
import type { PageState } from "../../native/docs.ts";
import { mathMl, type Formula } from "../../native/formulas.ts";
import { useApp } from "../../state/app.tsx";
import { ask } from "../ask.tsx";
import { useColumn } from "../column.tsx";
import { Surface, TextInput } from "../ground.tsx";
import { useGrowing } from "../growing.ts";
import { Icon } from "../icons.tsx";
import { Button, Txt, useKeyboardHeight } from "../kit.tsx";
import { NavBar } from "../nav-bar.tsx";
import { Press } from "../press.tsx";
import { pageInset, radius, useTheme } from "../theme.ts";
import { useBack } from "../use-back.ts";
import { EDGE, FormulaCrop, MONO, SetFormula } from "./card.tsx";

const PAD = 14;
/** Shown pale while there is nothing yet: how LaTeX is written says more than an explanation. */
const EXAMPLE = "E=mc^2";

export function FormulaEditor({ docId, page, formula, onDone, onClose }: { docId: string; page: PageState | undefined; formula: Pick<Formula, "box" | "tex">; onDone: (tex: string) => void; onClose: () => void }) {
  const { t } = useApp();
  const { c, fx, shadow } = useTheme();
  const { width, side } = useColumn();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const [text, setText] = useState(formula.tex);
  const [good, setGood] = useState(formula.tex);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const lines = useGrowing(50, 132);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const caret = useRef({ start: formula.tex.length, end: formula.tex.length });
  const gap = useMemo(() => text.includes("{}"), [text]);

  useEffect(() => {
    let live = true;
    const wait = setTimeout(() => {
      const tex = text.trim();
      if (tex === "") {
        setGood("");
        setOpen(false);
        return;
      }
      void mathMl([tex]).then(
        ([ml]) => {
          if (!live) return;
          setOpen(ml === null);
          if (ml !== null) setGood(tex);
        },
        () => undefined,
      );
    }, 90);
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [text]);
  useEffect(() => {
    const id = setTimeout(() => input.current?.focus(), 260);
    return () => clearTimeout(id);
  }, []);

  const moveTo = (start: number, end: number) => {
    caret.current = { start, end };
    // The field has to have the new text before its cursor can go there.
    setTimeout(() => input.current?.setSelection(start, end), 30);
  };
  const put = (sign: string) => {
    const next: Typed = insertSign({ text, ...caret.current }, sign);
    setText(next.text);
    moveTo(next.start, next.end);
  };
  const jump = () => {
    const at = nextGap(text, caret.current.end);
    if (at !== null) moveTo(at, at);
  };

  const changed = tidyTex(text) !== tidyTex(formula.tex);
  const ready = text.trim() !== "" && !open && good.trim() === text.trim();
  const leave = () => {
    if (!changed) return onClose();
    ask(t("rd.keep"), undefined, [
      { text: t("rd.keep.no"), style: "destructive", onPress: onClose },
      ...(ready ? [{ text: t("rd.keep.yes"), onPress: () => onDone(tidyTex(text)) }] : [{ text: t("fm.edit"), style: "cancel" as const }]),
    ]);
  };
  useBack(leave);
  const inner = width - 2 * pageInset - 2 * PAD;

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, backgroundImage: fx.canvas }]}>
      <NavBar title={t(formula.tex ? "fm.edit" : "fm.type")} icon="close" onBack={leave} actions={<Button size="sm" title={t("common.done")} disabled={!ready} onPress={() => (changed ? onDone(tidyTex(text)) : onClose())} style={{ marginRight: 6 }} />} />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 6, paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
        <Surface style={{ borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: PAD, gap: 12 }}>
          {page && formula.box ? (
            <>
              <FormulaCrop docId={docId} page={page} box={formula.box} width={inner} maxHeight={keyboard > 0 ? 88 : 150} label={t("tl.original")} />
              <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border }} />
            </>
          ) : null}
          {good.trim() ? (
            <View style={{ minHeight: 64, justifyContent: "center", paddingHorizontal: EDGE }}>
              <SetFormula tex={good} color={open ? c.textTertiary : undefined} />
            </View>
          ) : (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ minHeight: 64, justifyContent: "center", paddingHorizontal: EDGE }}>
              <SetFormula tex={EXAMPLE} color={c.textDisabled} />
            </View>
          )}
        </Surface>
      </ScrollView>
      <Surface style={{ backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingBottom: keyboard > 0 ? keyboard : Math.max(insets.bottom, 8), paddingHorizontal: side }}>
        <View style={{ paddingHorizontal: pageInset, paddingTop: 12 }}>
          <TextInput
            ref={input}
            value={text}
            onChangeText={setText}
            onSelectionChange={(e) => (caret.current = e.nativeEvent.selection)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            multiline
            onContentSizeChange={lines.onContentSizeChange}
            placeholder={EXAMPLE}
            placeholderTextColor={c.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            accessibilityLabel={t("fm.field")}
            selectionColor={c.primary}
            cursorColor={c.primary}
            style={{ ...lines.height, borderRadius: radius.md, borderWidth: focused ? 2 : 1, borderColor: open ? c.warning : focused ? c.primary : c.borderControl, backgroundColor: c.surface, color: c.text, fontFamily: MONO, fontSize: 15, paddingHorizontal: focused ? 13 : 14, paddingVertical: focused ? 11 : 12, textAlignVertical: "center" }}
          />
          <View style={{ height: 24, justifyContent: "center" }}>
            {open ? (
              <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <Icon name="warning" size={14} color={c.warning} />
                <Txt v="label" color={c.textSecondary} style={{ fontWeight: "400" }}>
                  {t("fm.open")}
                </Txt>
              </View>
            ) : null}
          </View>
        </View>
        <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: pageInset - 4, paddingBottom: 8, gap: 6 }}>
          {gap ? (
            <Key label={t("fm.gap")} onPress={jump} strong>
              {t("fm.gap")}
            </Key>
          ) : null}
          {SIGNS.map((s) => (
            <Key key={s.put} label={t("fm.sign", { sign: s.show })} onPress={() => put(s.put)}>
              {s.show}
            </Key>
          ))}
        </ScrollView>
      </Surface>
    </View>
  );
}

function Key({ children, label, onPress, strong }: { children: string; label: string; onPress: () => void; strong?: boolean }) {
  const { c } = useTheme();
  return (
    <Press ground={strong ? "surface" : undefined} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ minWidth: 46, height: 44, paddingHorizontal: 10, borderRadius: radius.md, backgroundColor: strong ? c.primarySubtle : c.bgSecondary, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      <Txt v={strong ? "footnote" : "body"} weight={strong ? "600" : "500"} color={strong ? c.primaryText : c.text}>
        {children}
      </Txt>
    </Press>
  );
}
