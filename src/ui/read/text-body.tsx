/**
 * The text itself, in one piece: choosing, copying and correcting work as in every other text field
 * of the phone, only that the keyboard stays away until somebody wants to correct something.
 */
import { forwardRef, useImperativeHandle, useMemo, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { ScrollView, StyleSheet, View, type ScrollViewInstance, type TextInputInstance, type TextStyle } from "react-native";
import { runsFromTheRight } from "@freedomscan/ocr/documents";
import { hue } from "@freedomscan/ui/tokens";
import type { Span } from "../../lib/read/page-text.ts";
import { useColumn } from "../column.tsx";
import { Text, TextInput } from "../ground.tsx";
import { isReducedMotion } from "../motion.ts";
import { alpha, onBrand, pageInset, textStyle, useTheme } from "../theme.ts";

export type Look = "entity" | "unsure" | "hit" | "hitNow" | "spoken" | "title";
/** The empty line between two paragraphs, which needs less room than a line. */
type Inner = Look | "gap";
export interface Styled extends Span {
  look: Look;
}

export interface TextBodyHandle {
  /** Picks a piece as if a finger had done it. */
  choose(start: number, end: number): void;
  /** Brings a place into view. */
  show(at: number): void;
  /** Nothing is picked any more. */
  leave(): void;
  /** The first letter that is in view. */
  first(): number;
}

interface Run {
  text: string;
  looks: Inner[];
}
/** Pieces of the text with what they look like; where several meet, the later ones in the list win colour by colour. */
function runs(text: string, looks: readonly Styled[]): Run[] {
  const all: (Span & { look: Inner })[] = [...looks];
  for (const m of text.matchAll(/(?<=\n)\n/g)) all.push({ start: m.index, end: m.index + 1, look: "gap" });
  const cuts = [...new Set([0, text.length, ...all.flatMap((l) => [l.start, l.end])])].filter((n) => n >= 0 && n <= text.length).sort((a, b) => a - b);
  const out: Run[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i]!, cuts[i + 1]!];
    const on = all.filter((l) => l.start <= a && l.end >= b).map((l) => l.look);
    const last = out[out.length - 1];
    if (last && last.looks.join() === on.join()) last.text += text.slice(a, b);
    else out.push({ text: text.slice(a, b), looks: on });
  }
  return out;
}

/** React Native takes a colour of plain 0 for "none given" and draws black. */
const UNSEEN = "#00000001";

/** The field for correcting. It keeps what it was given at first: the phone's keyboard composes in it, and nobody may write into that. */
function Writer({ text, at, onReady, field, ...rest }: ComponentProps<typeof TextInput> & { text: string; at: number; onReady: () => void; field: Ref<TextInputInstance> & { current: TextInputInstance | null } }) {
  const [first] = useState(text);
  const placed = useRef(false);
  return (
    <TextInput
      {...rest}
      ref={field}
      defaultValue={first}
      autoFocus
      onLayout={() => {
        if (placed.current) return;
        placed.current = true;
        setTimeout(() => {
          field.current?.focus();
          field.current?.setSelection(at, at);
          onReady();
        }, 60);
      }}
    />
  );
}

export const TextBody = forwardRef<
  TextBodyHandle,
  {
    text: string;
    looks: readonly Styled[];
    editing: boolean;
    /** While somebody corrects: what the field says by now. */
    now?: string;
    /** Where the cursor goes when correcting starts. */
    startAt?: number;
    /** `start === end`: the cursor. */
    onChoose: (start: number, end: number) => void;
    onType: (text: string) => void;
    label: string;
    header?: ReactNode;
    footer?: ReactNode;
    /** Room at the end so that the last line isn't against the bar. */
    bottom?: number;
  }
>(function TextBody({ text, looks, editing, now, startAt = 0, onChoose, onType, label, header, footer, bottom = 28 }, handle) {
  const { c } = useTheme();
  const { side } = useColumn();
  const scroll = useRef<ScrollViewInstance>(null);
  const input = useRef<TextInputInstance>(null);
  const top = useRef(0);
  const view = useRef({ y: 0, h: 0 });
  /** Last letter and place of every line on the screen. */
  const rows = useRef<{ end: number; y: number; h: number }[]>([]);
  const wanted = useRef<number | null>(null);

  const go = (at: number) => {
    const row = rows.current.find((r) => at < r.end) ?? rows.current[rows.current.length - 1];
    if (!row) return void (wanted.current = at);
    wanted.current = null;
    const y = top.current + row.y;
    const { y: from, h } = view.current;
    if (y > from + 12 && y + row.h < from + h - 24) return;
    scroll.current?.scrollTo({ y: Math.max(0, y - h * 0.32), animated: !isReducedMotion() });
  };
  useImperativeHandle(handle, () => ({
    choose: (start, end) => {
      input.current?.focus();
      input.current?.setSelection(start, end);
      go(start);
    },
    show: go,
    leave: () => input.current?.blur(),
    first: () => {
      const y = view.current.y - top.current;
      const i = rows.current.findIndex((r) => r.y + r.h * 0.5 > y);
      return i > 0 ? rows.current[i - 1]!.end : 0;
    },
  }));
  /** When the cursor was put in its place. Until then, and for a moment after, the field says it is at the start. */
  const ready = useRef(0);
  if (!editing) ready.current = 0;

  // Arabic begins at the right edge.
  const leftward = useMemo(() => runsFromTheRight(text), [text]);
  const base = useMemo<TextStyle>(() => ({ ...textStyle("body"), fontSize: 17, lineHeight: 29, letterSpacing: 0, color: c.text, includeFontPadding: false, ...(leftward ? { textAlign: "right" } : {}) }), [c, leftward]);
  const styles = useMemo<Record<Inner, TextStyle>>(
    () => ({
      title: { fontWeight: "600" },
      gap: { fontSize: 8, lineHeight: 13 },
      entity: { color: c.primaryText, textDecorationLine: "underline" },
      unsure: { backgroundColor: alpha(hue.amber.main, 0.2) },
      hit: { backgroundColor: alpha(hue.amber.main, 0.28) },
      hitNow: { backgroundColor: hue.amber.main, color: onBrand },
      spoken: { backgroundColor: c.primarySubtleStrong },
    }),
    [c],
  );
  const paint = (list: readonly Styled[]): ReactNode[] =>
    runs(text, list).map((p, i) =>
      p.looks.length === 0 ? (
        p.text
      ) : (
        <Text key={i} style={p.looks.map((l) => styles[l])}>
          {p.text}
        </Text>
      ),
    );
  const parts = useMemo(() => (editing ? [] : paint(looks)), [text, looks, editing, styles]);
  /** Only what changes how wide and high the letters are. */
  const shape = useMemo(() => (editing ? [] : paint(looks.filter((l) => l.look === "title"))), [text, editing, styles]);
  /** Android's text field keeps the height of its first text: another text gets another field. */
  const field0 = useRef({ text, n: 0 });
  if (field0.current.text !== text) field0.current = { text, n: field0.current.n + 1 };
  const field = {
    multiline: true,
    scrollEnabled: false,
    textAlignVertical: "top",
    textBreakStrategy: "simple",
    selectionColor: alpha(c.primary, 0.28),
    selectionHandleColor: c.primary,
    cursorColor: c.primary,
    accessibilityLabel: label,
    underlineColorAndroid: "transparent",
    autoCorrect: false,
    spellCheck: false,
    onSelectionChange: (e: { nativeEvent: { selection: Span } }) => {
      const { start, end } = e.nativeEvent.selection;
      if (editing && (ready.current === 0 || (end === 0 && startAt > 0 && Date.now() - ready.current < 500))) return;
      onChoose(start, end);
    },
    style: [base, { padding: 0, minHeight: 29 }],
  } as const;

  return (
    <View style={{ flex: 1 }}>
    <ScrollView
      ref={scroll}
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      // A tap must not make the text jump; while typing the cursor stays in view by itself.
      scrollsChildToFocus={editing}
      scrollEventThrottle={32}
      onScroll={(e) => (view.current.y = e.nativeEvent.contentOffset.y)}
      onLayout={(e) => (view.current.h = e.nativeEvent.layout.height)}
      contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 6, paddingBottom: bottom }}
    >
      {header}
      <View onLayout={(e) => (top.current = e.nativeEvent.layout.y)}>
        {/* What is seen while reading: colours may change here at any time. The field above it is only there for choosing.
            It also tells where the lines are, which the field doesn't. */}
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
          <Text
            textBreakStrategy="simple"
            style={[base, editing ? { opacity: 0 } : null]}
            onTextLayout={(e) => {
              let end = 0;
              rows.current = e.nativeEvent.lines.map((l) => ({ end: (end += l.text.length), y: l.y, h: l.height }));
              if (wanted.current !== null) go(wanted.current);
            }}
          >
            {editing ? (now ?? text) : parts}
          </Text>
        </View>
        {editing ? (
          <Writer
            key="write"
            {...field}
            field={input}
            text={text}
            at={startAt}
            onReady={() => {
              ready.current = Date.now();
              onChoose(startAt, startAt);
              go(startAt);
            }}
            onChangeText={onType}
          />
        ) : (
          <TextInput key={`read${field0.current.n}`} ref={input} {...field} style={[field.style, { color: UNSEEN }]} showSoftInputOnFocus={false} caretHidden onChangeText={onType}>
            {shape}
          </TextInput>
        )}
      </View>
      {footer}
    </ScrollView>
      {/* Lines leave under a soft edge instead of being cut. */}
      <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, height: 12, backgroundImage: `linear-gradient(to bottom, ${c.surface}, ${alpha(c.surface, 0)})` }} />
    </View>
  );
});
