/** Stands on the keyboard while a blank is filled in: which one it is, what the card has for it, and the words. */
import type { ProfileCard } from "@freedomscan/schema";
import { useEffect, useRef, useState } from "react";
import { Keyboard, View, type TextInputInstance } from "react-native";
import { type BlankValue, shownText, titleOf, typedValue } from "@freedomscan/core/sheet";
import type { FoundBlank as Blank } from "@freedomscan/ocr/blanks";
import { isoDate } from "../../lib/time.ts";
import { useApp } from "../../state/app.tsx";
import { Calendar } from "../calendar.tsx";
import { DarkChip, darkSurface, dimText } from "../dark.tsx";
import { PanelRow } from "../editor/controls.tsx";
import { TextInput } from "../ground.tsx";
import { useGrowing } from "../growing.ts";
import { Icon } from "../icons.tsx";
import { IconButton, Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { alpha, camera, DARK_THEME, onCamera, textStyle } from "../theme.ts";
import type { Fill } from "./use-fill.ts";

/** Marks for a place where no box was found. */
const SIGNS = ["✓", "✕", "●"] as const;
/** More than this would be a list to read, not a choice to make. */
const MAX_CHOICES = 6;

/** What a blank is called; one without any print beside it by its number. */
export function useBlankName(fill: Fill): (b: Blank) => string {
  const { t } = useApp();
  return (b) => titleOf(b) || (fill.blanks.includes(b) ? t("ff.blank", { n: fill.blanks.indexOf(b) + 1 }) : t("ff.free"));
}

export function BlankBar({ fill, blank, card, cards, bottom, onHeight }: { fill: Fill; blank: Blank; /** The card that was used last. */ card: ProfileCard | null; cards: readonly ProfileCard[]; bottom: number; onHeight: (h: number) => void }) {
  const { t } = useApp();
  const c = DARK_THEME.c;
  const name = useBlankName(fill);
  const lines = useGrowing(44, 118);
  const input = useRef<TextInputInstance>(null);
  const known = fill.blanks.includes(blank);
  const value = fill.valueOf(blank);
  // "115/" is 115 on the page and has to stay as it was typed here.
  const [typed, setTyped] = useState({ name: blank.name, text: shownText(value) });
  const text = typed.name === blank.name && same(typedValue(blank, typed.text), value) ? typed.text : shownText(value);
  const [picking, setPicking] = useState(false);
  const latest = useRef({ fill, picking });
  latest.current = { fill, picking };
  // Android's back button takes the keyboard away: that ends writing too. The calendar only borrows the place.
  useEffect(() => {
    const focus = setTimeout(() => input.current?.focus(), 60);
    const sub = Keyboard.addListener("keyboardDidHide", () => !latest.current.picking && latest.current.fill.show(null));
    return () => {
      clearTimeout(focus);
      sub.remove();
    };
  }, []);
  const put = (v: BlankValue) => {
    setTyped({ name: blank.name, text: shownText(v) });
    fill.write(blank, v);
  };
  const done = () => {
    Keyboard.dismiss();
    fill.show(null);
  };
  const next = () => (fill.canStep(1) ? fill.step(1) : done());
  const choices = known ? fill.choices(blank, cards, card).filter((x) => !same(x.value, value)).slice(0, MAX_CHOICES) : [];
  const day = fill.isDay(blank);
  const today = day ? fill.day(blank, isoDate(new Date())) : null;
  const doubt = fill.doubts.find((d) => d.blank === blank)?.doubt;
  return (
    <View onLayout={(e) => onHeight(e.nativeEvent.layout.height)} style={{ position: "absolute", left: 0, right: 0, bottom, backgroundColor: camera.panel, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 6, paddingBottom: 8, gap: 4 }}>
      <View style={{ minHeight: 40, flexDirection: "row", alignItems: "center", paddingLeft: 16, paddingRight: 6 }}>
        <View style={{ flex: 1 }} accessibilityLiveRegion="polite">
          <Txt v="subhead" color={onCamera} lines={1} style={{ fontWeight: "600" }}>
            {name(blank)}
          </Txt>
          {doubt ? (
            <Txt v="caption" color={c.warning} lines={1}>
              {t(`ff.doubt.${doubt}`)}
            </Txt>
          ) : null}
        </View>
        {known ? (
          <>
            <IconButton size={40} icon="moveUp" color={onCamera} label={t("ff.prev")} disabled={!fill.canStep(-1)} onPress={() => fill.step(-1)} />
            <IconButton size={40} icon="moveDown" color={onCamera} label={t("ff.next")} disabled={!fill.canStep(1)} onPress={() => fill.step(1)} />
          </>
        ) : null}
      </View>
      {choices.length > 0 || today || !known || blank.options ? (
        <PanelRow scroll style={{ gap: 6, minHeight: 40 }}>
          {today && !same(today, value) ? <DarkChip icon="clock" label={t("ff.today")} onPress={() => put(today)} /> : null}
          {day ? (
            <DarkChip
              icon="calendar"
              label={t("ff.calendar")}
              onPress={() => {
                latest.current.picking = true;
                setPicking(true);
                Keyboard.dismiss();
              }}
            />
          ) : null}
          {blank.options?.map((o, i) => <DarkChip key={o} label={blank.optionLabels?.[i] ?? o} selected={value === o} onPress={() => put(value === o ? "" : o)} />)}
          {choices.filter((x) => x.key !== "today").map((x) => <DarkChip key={`${x.who?.id ?? ""}${x.key}${x.text}`} {...(x.who ? { icon: "family" as const } : {})} label={x.text.replace(/\n/g, " ")} onPress={() => put(x.value)} />)}
          {!known ? SIGNS.map((s) => <DarkChip key={s} label={s} onPress={() => put(s)} />) : null}
        </PanelRow>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12 }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "flex-end", borderRadius: 14, backgroundColor: darkSurface }}>
          <TextInput
            ref={input}
            value={text}
            onChangeText={(v) => {
              setTyped({ name: blank.name, text: v });
              fill.write(blank, typedValue(blank, v));
            }}
            multiline={Boolean(blank.multiline)}
            keyboardType={fill.keys(blank)}
            onContentSizeChange={blank.multiline ? lines.onContentSizeChange : undefined}
            // A field of a PDF takes no more than it says; on paper spaces between the cells may be typed as well.
            maxLength={blank.field !== undefined ? blank.maxLength : blank.cells && blank.maxLength ? blank.maxLength + 4 : undefined}
            submitBehavior="submit"
            returnKeyType={fill.canStep(1) ? "next" : "done"}
            onSubmitEditing={next}
            placeholder={t(blank.units ? "ff.type.date" : "ff.type")}
            placeholderTextColor={dimText}
            accessibilityLabel={name(blank)}
            autoCorrect={false}
            selectionColor={c.primary}
            cursorColor={c.primary}
            keyboardAppearance="dark"
            style={[textStyle("body"), { flex: 1, minHeight: 44, ...(blank.multiline ? lines.height : null), color: onCamera, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, lineHeight: undefined, textAlignVertical: "center" }]}
          />
          {text ? <IconButton size={44} icon="close" color={alpha(onCamera, 0.7)} label={t("ff.clear")} onPress={() => put(blank.units ? blank.units.map(() => "") : "")} /> : null}
        </View>
        <Press accessibilityRole="button" accessibilityLabel={t("common.done")} onPress={done} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          <Icon name="check" size={24} color={c.onAccent} />
        </Press>
      </View>
      <Sheet
        visible={picking}
        onClose={() => {
          setPicking(false);
          fill.show(null);
        }}
        title={name(blank)}
        closeLabel={t("common.close")}
      >
        <Calendar
          value={null}
          onChange={(iso) => {
            const v = fill.day(blank, iso);
            if (v) put(v);
            setPicking(false);
            fill.show(null);
          }}
        />
      </Sheet>
    </View>
  );
}

const same = (a: BlankValue, b: BlankValue): boolean => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i]) : (a || "") === (b || ""));
