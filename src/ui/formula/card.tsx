/** One formula: how it stands on the page, how it was read, and its LaTeX to take along. */
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { plainMath } from "../../lib/ai/math.ts";
import { shownTex } from "../../lib/formula/latex.ts";
import type { PageState } from "../../native/docs.ts";
import type { Formula } from "../../native/formulas.ts";
import { useApp } from "../../state/app.tsx";
import { usePageUri } from "../../state/docs.ts";
import { Thinking } from "../ai.tsx";
import { Surface } from "../ground.tsx";
import { Icon } from "../icons.tsx";
import { IconButton, TextLink, Txt } from "../kit.tsx";
import { MathText } from "../math-text.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";
import type { Job } from "./use-formulas.ts";

export const MONO = Platform.select({ ios: "Menlo", default: "monospace" });
const PAD = 14;

/** Heights by formula: a card that comes back into view is as tall as it was. */
const heights = new Map<string, number>();

/** Set, and as tall as last time until it is there again. */
export function SetFormula({ tex, color }: { tex: string; color?: string }) {
  const [least, setLeast] = useState(heights.get(tex) ?? 0);
  return (
    <View
      style={{ minHeight: least, justifyContent: "center" }}
      onLayout={(e) => {
        heights.set(tex, e.nativeEvent.layout.height);
        if (least) setLeast(0);
      }}
    >
      <MathText text={shownTex(tex)} color={color} />
    </View>
  );
}

/** Around the writing, so that it doesn't touch the edge of its slip; the set formula starts at the same place. */
export const EDGE = 8;
/**
 * Widths of the whole page, in columns, so that its letters are about as big as the set ones; the
 * largest is for small print. Only a few: cards with the same one share the decoded picture.
 */
const SCALES = [3.4, 2.6, 1.9, 1.4, 1];
const SMALL = 34;

/** The formula as it stands on the page, cut out along its frame: a slip of paper. */
export function FormulaCrop({ docId, page, box, width, maxHeight = 88, label }: { docId: string; page: PageState; box: NonNullable<Formula["box"]>; width: number; maxHeight?: number; label?: string }) {
  const { c, scheme } = useTheme();
  const uri = usePageUri(docId, page, "image");
  const aspect = page.width / Math.max(1, page.height);
  const wide = Math.max(0.01, box[2] - box[0]);
  const high = Math.max(0.004, box[3] - box[1]) / aspect;
  const column = width - 2 * EDGE;
  const most = Math.min(column / wide, maxHeight / high);
  const w = (SCALES.find((k) => k * column <= most && (k < 3 || high * k * column < SMALL)) ?? most / column) * column;
  return (
    <Surface accessible={!!label} accessibilityRole={label ? "image" : undefined} accessibilityLabel={label} style={{ alignSelf: "flex-start", borderRadius: 7, borderWidth: 1, borderColor: scheme === "dark" ? c.paper : c.border, backgroundColor: c.paper, paddingHorizontal: EDGE - 1, paddingVertical: 5 }}>
      <View style={{ width: wide * w, height: high * w, overflow: "hidden" }}>
        {uri ? <Image cachePolicy="memory" source={{ uri }} style={{ position: "absolute", left: -box[0] * w, top: (-box[1] * w) / aspect, width: w, height: w / aspect }} contentFit="fill" transition={120} accessibilityIgnoresInvertColors /> : null}
      </View>
    </Surface>
  );
}

/** Without `formula` it is being read, was not because of a problem (`waits`), or could not be (`unread`). */
export function FormulaCard({ docId, page, place, formula, waits, unread, n, width, onCopy, onEdit, onMore, onChecked, onForget }: { docId: string; page: PageState | undefined; place: Pick<Job, "box">; formula?: Formula; waits?: boolean; unread?: boolean; /** 1-based. */ n: number; width: number; onCopy: (tex: string) => void; onEdit: () => void; onMore: () => void; /** Somebody compared it: it is right. */ onChecked: () => void; onForget: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const inner = width - 2 * PAD;
  const name = t("fm.frame", { n });
  return (
    <Surface style={{ width, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: PAD, gap: 12 }}>
      {page && place.box ? <FormulaCrop docId={docId} page={page} box={place.box} width={inner} label={name} /> : null}
      {formula ? (
        <>
          <View style={{ paddingHorizontal: EDGE, paddingVertical: 2 }}>
            <SetFormula tex={formula.tex} />
          </View>
          {formula.check ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginVertical: -8, paddingLeft: EDGE }}>
              <Icon name="warning" size={17} color={c.warning} />
              <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
                {t("fm.check")}
              </Txt>
              <TextLink label={t("fm.check.ok")} onPress={onChecked} />
            </View>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", marginRight: -6 }}>
            <Press
              accessibilityRole="button"
              accessibilityLabel={`${t("fm.copy.tex")}, ${plainMath(shownTex(formula.tex))}`}
              onPress={() => {
                onCopy(formula.tex);
                setCopied(true);
                clearTimeout(timer.current);
                timer.current = setTimeout(() => setCopied(false), 1600);
              }}
              style={{ flex: 1, minHeight: 44, borderRadius: radius.md, backgroundColor: c.bgSecondary, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 12, paddingRight: 11, paddingVertical: 8, overflow: "hidden" }}
            >
              <Txt v="footnote" lines={2} color={c.textSecondary} style={{ flex: 1, fontFamily: MONO, fontWeight: "400", fontSize: 12.5, lineHeight: 18, letterSpacing: 0 }}>
                {formula.tex.replace(/\s+/g, " ")}
              </Txt>
              <Icon name={copied ? "check" : "copy"} size={19} color={copied ? c.success : c.primaryText} />
            </Press>
            <IconButton icon="edit" label={`${t("fm.edit")}, ${name}`} size={44} color={c.textSecondary} onPress={onEdit} />
            <IconButton icon="moreVert" label={`${t("common.more")}, ${name}`} size={44} color={c.textSecondary} onPress={onMore} style={{ marginLeft: -6 }} />
          </View>
        </>
      ) : unread ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingLeft: EDGE, marginRight: -6 }}>
          <Icon name="warning" size={17} color={c.warning} />
          <Txt v="footnote" color={c.textSecondary} style={{ flex: 1 }}>
            {t("fm.unread")}
          </Txt>
          <IconButton icon="edit" label={`${t("fm.way.type")}, ${name}`} size={44} color={c.primaryText} onPress={onEdit} />
          <IconButton icon="close" label={`${t("fm.remove")}, ${name}`} size={44} color={c.textSecondary} onPress={onForget} style={{ marginLeft: -6 }} />
        </View>
      ) : (
        <View accessible accessibilityLabel={t(waits ? "fm.waits" : "fm.working")} style={{ minHeight: 48, flexDirection: "row", alignItems: "center", paddingHorizontal: EDGE }}>
          {waits ? (
            <Txt v="footnote" color={c.textTertiary}>
              {t("fm.waits")}
            </Txt>
          ) : (
            <Thinking />
          )}
        </View>
      )}
    </Surface>
  );
}
