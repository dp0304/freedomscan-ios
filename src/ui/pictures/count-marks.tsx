/**
 * Dots with numbers over a photo that is being counted, and the area that counts. While the photo is
 * zoomed they move with it; once it rests they are drawn again at the size of the screen, so numbers
 * stay sharp and as large as they are read.
 */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useAnimatedReaction } from "react-native-reanimated";
import Svg, { Path, Text as SvgText } from "react-native-svg";
import { scheduleOnRN } from "react-native-worklets";
import { areaFrom, KIND_COLORS, KIND_SHAPES, marksOf, shapePath, type Mark, type Place, type Tally } from "../../lib/pictures/tally.ts";
import type { PaperView } from "../zoom.tsx";
import { camera } from "../theme.ts";

interface Part {
  /** Scale it is drawn for, and the part of the page that is drawn. */
  k: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What can be seen now, with a rim so that moving a little shows no gap. */
function usePart(box: { w: number; h: number }, view: PaperView): Part {
  const whole: Part = { k: 1, x: 0, y: 0, w: box.w, h: box.h };
  const [part, setPart] = useState<Part>(whole);
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(wait.current), []);
  useEffect(() => setPart(whole), [box.w, box.h]);
  const moved = (s: number, x: number, y: number) => {
    clearTimeout(wait.current);
    wait.current = setTimeout(() => {
      if (s < 1.03) return setPart((p) => (p.k === 1 && p.w === box.w && p.h === box.h ? p : whole));
      const left = view.width / 2 + view.offX + x - (box.w * s) / 2;
      const top = view.height / 2 + view.offY + y - (box.h * s) / 2;
      const rim = 0.3;
      const x0 = Math.max(0, (-left - view.width * rim) / s);
      const y0 = Math.max(0, (-top - view.height * rim) / s);
      setPart({ k: s, x: x0, y: y0, w: Math.min(box.w, (view.width * (1 + rim) - left) / s) - x0, h: Math.min(box.h, (view.height * (1 + rim) - top) / s) - y0 });
    }, 90);
  };
  useAnimatedReaction(
    () => ({ s: view.s.value, x: view.x.value, y: view.y.value }),
    (now, was) => {
      if (was && (was.s !== now.s || was.x !== now.x || was.y !== now.y)) scheduleOnRN(moved, now.s, now.x, now.y);
    },
  );
  return part;
}

export function CountMarks({ tally, pending, box, view, drawing, onArea }: { tally: Tally; /** Tapped just now; the rest is still being looked for. */ pending: Place | null; box: { w: number; h: number }; view: PaperView; /** A finger draws the area. */ drawing: boolean; onArea: (area: Place[]) => void }) {
  const part = usePart(box, view);
  const [line, setLine] = useState<Place[]>([]);
  const points = useRef<Place[]>([]);
  const start = (x: number, y: number) => {
    points.current = [{ x: x / box.w, y: y / box.w }];
    setLine(points.current);
  };
  const add = (x: number, y: number) => {
    const p = { x: Math.min(1, Math.max(0, x / box.w)), y: Math.min(box.h / box.w, Math.max(0, y / box.w)) };
    const last = points.current.at(-1);
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.006) return;
    points.current = [...points.current, p];
    setLine(points.current);
  };
  const end = () => {
    const area = areaFrom(points.current);
    points.current = [];
    setLine([]);
    if (area) onArea(area);
  };
  const pan = usePanGesture({
    enabled: drawing,
    maxPointers: 1,
    minDistance: 1,
    onActivate: (e) => {
      "worklet";
      scheduleOnRN(start, e.x, e.y);
    },
    onUpdate: (e) => {
      "worklet";
      scheduleOnRN(add, e.x, e.y);
    },
    onFinalize: () => {
      "worklet";
      scheduleOnRN(end);
    },
  });
  const area = line.length > 1 ? line : tally.area;
  return (
    <GestureDetector gesture={pan}>
      <View collapsable={false} pointerEvents={drawing ? "auto" : "none"} style={{ width: box.w, height: box.h }}>
        <View pointerEvents="none" style={{ position: "absolute", left: part.x, top: part.y, width: part.w * part.k, height: part.h * part.k, transform: [{ scale: 1 / part.k }], transformOrigin: "left top" }}>
          <Drawing tally={tally} pending={pending} area={area} open={line.length > 1} part={part} width={box.w} />
        </View>
      </View>
    </GestureDetector>
  );
}

const Drawing = memo(function Drawing({ tally, pending, area, open, part, width }: { tally: Tally; pending: Place | null; area: readonly Place[] | null; open: boolean; part: Part; width: number }) {
  const { k } = part;
  const [w, h] = [part.w * k, part.h * k];
  const at = (p: Place) => ({ x: (p.x * width - part.x) * k, y: (p.y * width - part.y) * k });
  const kinds = useMemo(() => tally.kinds.map((kind) => ({ kind, marks: marksOf(tally, kind.id) })), [tally]);
  const shown = (m: Mark) => {
    const p = at(m);
    const r = m.r * width * k;
    return p.x > -r && p.y > -r && p.x < w + r && p.y < h + r;
  };
  const outline = area && area.length > 1 ? `M${area.map((p) => (({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`)(at(p))).join("L")}` : null;
  return (
    <Svg width={w} height={h}>
      {outline ? (
        <>
          {open ? null : <Path d={`M0 0H${w}V${h}H0z${outline}z`} fill={camera.panel} fillOpacity={0.45} fillRule="evenodd" />}
          <Path d={open ? outline : `${outline}z`} stroke="#FFFFFF" strokeWidth={2} strokeDasharray={open ? undefined : "7 5"} strokeLinejoin="round" fill="none" />
        </>
      ) : null}
      {kinds.map(({ kind, marks }) => {
        const color = KIND_COLORS[kind.look % KIND_COLORS.length] as string;
        const shape = KIND_SHAPES[kind.look % KIND_SHAPES.length] as (typeof KIND_SHAPES)[number];
        const all = marks.map((m, i) => ({ m, i, ...at(m), r: m.r * width * k })).filter((d) => shown(d.m));
        // Too small for numbers: they come with zooming in.
        const numbers = all.length > 0 && (all[Math.floor(all.length / 2)] as { r: number }).r >= 9.5;
        // The thing itself has to stay visible: that is what is checked.
        const size = (r: number, digits: number) => Math.min(13, (r * 0.76) / (0.44 + 0.27 * digits));
        const badge = (r: number, i: number) => {
          const digits = String(i + 1).length;
          return numbers ? size(r, digits) * (0.44 + 0.27 * digits) : Math.min(4.5, Math.max(2.4, r * 0.45));
        };
        return (
          <FragmentKind
            key={kind.id}
            rings={all.map((d) => shapePath(shape, d.x, d.y, Math.max(3, d.r * 0.94))).join("")}
            dots={all.map((d) => shapePath("circle", d.x, d.y, badge(d.r, d.i))).join("")}
            color={color}
            stroke={numbers ? 2 : 1.5}
            texts={numbers ? all.map((d) => ({ n: d.i + 1, x: d.x, y: d.y, size: size(d.r, String(d.i + 1).length) })) : []}
          />
        );
      })}
      {pending ? (({ x, y }) => <Path d={`${shapePath("circle", x, y, 5)}${shapePath("circle", x, y, 13)}`} fill="#FFFFFF" fillRule="evenodd" fillOpacity={0.9} stroke={camera.panel} strokeOpacity={0.4} strokeWidth={1} />)(at(pending)) : null}
    </Svg>
  );
});

function FragmentKind({ rings, dots, color, stroke, texts }: { rings: string; dots: string; color: string; stroke: number; texts: { n: number; x: number; y: number; size: number }[] }) {
  if (!rings) return null;
  return (
    <>
      <Path d={rings} stroke="#FFFFFF" strokeOpacity={0.75} strokeWidth={stroke + 1.6} fill="none" />
      <Path d={rings} stroke={color} strokeWidth={stroke} fill="none" />
      <Path d={dots} fill={color} fillOpacity={0.9} />
      {texts.map((x) => (
        <SvgText key={x.n} x={x.x} y={x.y + x.size * 0.36} fontSize={x.size} fontWeight="700" fill="#FFFFFF" textAnchor="middle">
          {x.n}
        </SvgText>
      ))}
    </>
  );
}

/** The mark of a kind on its own, for its tile and lists. */
export function KindMark({ look, size = 16 }: { look: number; size?: number }) {
  return (
    <Svg width={size} height={size}>
      <Path d={shapePath(KIND_SHAPES[look % KIND_SHAPES.length] as "circle", size / 2, size / 2, size * 0.36)} fill={KIND_COLORS[look % KIND_COLORS.length]} />
    </Svg>
  );
}
