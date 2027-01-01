/** Frames that stay on the codes while the phone moves, each with a word on what it is. A tap opens it. */
import { useEffect, useRef } from "react";
import { View } from "react-native";
import Animated, { Easing, FadeOut, useAnimatedStyle, useSharedValue, withTiming, ZoomIn } from "react-native-reanimated";
import type { Quad } from "@freedomscan/imaging";
import { lineOf, type CodeContent } from "../../lib/codes/content.ts";
import { useApp } from "../../state/app.tsx";
import { Icon } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { useReducedMotion } from "../motion.ts";
import { Press } from "../press.tsx";
import { alpha, camera, DARK_THEME, onCamera } from "../theme.ts";
import { kindName, KINDS } from "./kinds.ts";

export interface SeenCode {
  key: string;
  content: CodeContent;
  /** Fractions of the view. */
  view: Quad | null;
  /** Noted already (one after the other). */
  done?: boolean;
}

const GAP = 10;
/** Frames come about eight times a second; in between they glide. */
const GLIDE = { duration: 130, easing: Easing.linear };
const TAG_H = 38;
/** Below this there is no room for words: the tag is a round sign. */
const WORDS_FROM = 86;

/** `foot`: the lowest point of the frame on the screen; `half`: half of its width there. */
type Place = { x: number; y: number; w: number; h: number; angle: number; foot: number; half: number };
function placeOf(q: Quad, width: number, height: number): Place {
  const p = q.map((v) => ({ x: v.x * width, y: v.y * height })) as unknown as Quad;
  const far = (a: number, b: number) => Math.hypot(p[b]!.x - p[a]!.x, p[b]!.y - p[a]!.y);
  const w = Math.max(44, (far(0, 1) + far(3, 2)) / 2) + GAP * 2;
  // A bar code is read along one line: its corners say little about how high it is.
  const h = Math.max(44, (far(0, 3) + far(1, 2)) / 2) + GAP * 2;
  const angle = Math.atan2(p[1]!.y - p[0]!.y, p[1]!.x - p[0]!.x);
  const x = (p[0]!.x + p[1]!.x + p[2]!.x + p[3]!.x) / 4;
  const y = (p[0]!.y + p[1]!.y + p[2]!.y + p[3]!.y) / 4;
  const [sin, cos] = [Math.abs(Math.sin(angle)), Math.abs(Math.cos(angle))];
  return { x, y, w, h, angle, foot: y + (sin * w + cos * h) / 2, half: (cos * w + sin * h) / 2 };
}

export function CodeMarks<T extends SeenCode>({ codes, width, height, bottom, tags, onPress }: { codes: readonly T[]; width: number; height: number; /** Tags stay above this. */ bottom: number; tags: boolean; onPress: (code: T) => void }) {
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, top: 0, width, height }}>
      {codes.map((c) => (c.view ? <Mark key={c.key} code={c} place={placeOf(c.view, width, height)} width={width} limit={height - bottom} tag={tags || c.done === true} onPress={() => onPress(c)} /> : null))}
    </View>
  );
}

function Mark({ code, place, width, limit, tag, onPress }: { code: SeenCode; place: Place; width: number; limit: number; tag: boolean; onPress: () => void }) {
  const { t } = useApp();
  const still = useReducedMotion();
  const { c } = DARK_THEME;
  const at = useSharedValue(place);
  const angle = useRef(place.angle);
  useEffect(() => {
    // The short way round: from 179° to −179° are two degrees.
    angle.current += Math.atan2(Math.sin(place.angle - angle.current), Math.cos(place.angle - angle.current));
    at.set(withTiming({ ...place, angle: angle.current }, GLIDE));
  }, [place.x, place.y, place.w, place.h, place.angle]);
  const frame = useAnimatedStyle(() => {
    const p = at.value;
    return { width: p.w, height: p.h, transform: [{ translateX: p.x - p.w / 2 }, { translateY: p.y - p.h / 2 }, { rotate: `${p.angle}rad` }] };
  });
  // The tag keeps to the width of its own code (what of it is on the screen), so neighbours don't cover each other.
  const seen = Math.min(width - 8, place.x + place.half) - Math.max(8, place.x - place.half);
  const wide = Math.min(260, Math.max(TAG_H, Math.round(seen / 12) * 12));
  const words = wide >= WORDS_FROM;
  const label = useAnimatedStyle(() => {
    const p = at.value;
    const middle = (Math.max(8, p.x - p.half) + Math.min(width - 8, p.x + p.half)) / 2;
    const x = Math.min(width - wide / 2 - 8, Math.max(wide / 2 + 8, middle));
    return { transform: [{ translateX: x - wide / 2 }, { translateY: Math.min(p.foot + 8, limit - TAG_H - 10) }] };
  });
  // Codes stand on white paper: a light frame would be lost there without its dark edge.
  const color = code.done ? c.success : c.accent;
  const said = `${kindName(t, code.content.kind)}, ${lineOf(code.content)}`;
  return (
    <>
      <Animated.View exiting={still ? undefined : FadeOut.duration(160)} style={[{ position: "absolute", left: 0, top: 0 }, frame]}>
        <Animated.View entering={still ? undefined : ZoomIn.duration(180)} style={{ flex: 1 }}>
          <Press accessibilityRole="button" accessibilityLabel={said} onPress={onPress} ripple={false} style={{ flex: 1, borderRadius: 16, borderWidth: 4, borderColor: color, boxShadow: "0 0 0 2px rgba(12,18,10,0.82), 0 2px 16px rgba(0,0,0,0.4)" }}>
            {null}
          </Press>
        </Animated.View>
      </Animated.View>
      {tag ? (
        <Animated.View pointerEvents="box-none" exiting={still ? undefined : FadeOut.duration(120)} style={[{ position: "absolute", left: 0, top: 0, width: wide, alignItems: "center" }, label]}>
          <Press accessibilityRole="button" accessibilityLabel={said} onPress={onPress} hitSlop={6} style={{ maxWidth: wide, minWidth: TAG_H, height: TAG_H, borderRadius: TAG_H / 2, paddingLeft: words ? 11 : 0, paddingRight: words ? 14 : 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, backgroundColor: alpha(camera.panel, 0.88), overflow: "hidden" }}>
            <Icon name={code.done ? "check" : KINDS[code.content.kind].icon} size={18} color={code.done ? c.success : onCamera} />
            {words ? (
              <Txt v="subhead" lines={1} color={onCamera} style={{ flexShrink: 1 }}>
                {lineOf(code.content) || kindName(t, code.content.kind)}
              </Txt>
            ) : null}
          </Press>
        </Animated.View>
      ) : null}
    </>
  );
}
