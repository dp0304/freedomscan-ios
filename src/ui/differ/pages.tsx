/** Both papers page by page, every difference marked where it stands. A finger on the page lays the other paper over it. */
import type { Change } from "@freedomscan/core/compare";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { changeAt, countKinds, countMarked, GROUPS, lyingOn, marksOn, OTHER, type Differ, type Marked, type Side, type Told } from "../../lib/differ.ts";
import type { PageState } from "../../lib/library/pages.ts";
import type { Paper } from "../../native/differ.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile } from "../art.tsx";
import { Surface } from "../ground.tsx";
import { HoldPill } from "../hold-pill.tsx";
import { Button, IconButton, Segmented, Txt } from "../kit.tsx";
import { alpha, LIGHT_THEME, pageInset, textStyle, useTheme } from "../theme.ts";
import { ZoomPager, ZoomPaper, type PaperView } from "../zoom.tsx";
import { Caret, KIND_LOOK, NUMBERING_LOOK, Sentence, SIDE_COLOR, useKinds, useWhere, type Papers } from "./parts.tsx";
import { usePicture } from "./use-differ.ts";

const PAD = { top: 14, bottom: 60, left: 14, right: 14 };

/** What one goes through with ‹ and ›: the places of the kind that is being looked at. */
export function groupOf(told: Told, id: string | null): readonly Change[] {
  const groups = GROUPS.map((g) => told[g]);
  return groups.find((g) => g.some((x) => x.id === id)) ?? groups.find((g) => g.length > 0) ?? [];
}

export interface View2 {
  side: Side;
  /** 0-based page of that side. */
  page: number;
  chosen: string | null;
}

/** Where to go for a change: the side that is in view, unless there is nothing of it there. */
export function viewOf(x: Change, side: Side): View2 {
  const on = x[side].places.length > 0 ? side : OTHER[side];
  return { side: on, page: Math.max(0, (x[on].places[0]?.page ?? 1) - 1), chosen: x.id };
}

export function PagesStage({ papers, result, told, view, onView }: { papers: Papers; result: Differ; told: Told; view: View2; onView: (v: View2) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [held, setHeld] = useState(false);
  const { side, chosen } = view;
  const paper = papers[side];
  const { pages } = paper.state;
  const index = Math.min(view.page, pages.length - 1);
  const all = useMemo(() => GROUPS.flatMap((g) => told[g]), [told]);
  const change = all.find((x) => x.id === chosen) ?? null;
  const doubtful = useMemo(() => new Set(told.doubt.map((x) => x.id)), [told]);
  useEffect(() => setHeld(false), [side, index]);

  const turn = (to: Side) => {
    if (to === side) return;
    if (change && change[to].places.length > 0) return onView(viewOf(change, to));
    const pair = lyingOn(result, side, index + 1);
    onView({ side: to, page: Math.min(papers[to].state.pages.length, pair?.page ?? index + 1) - 1, chosen });
  };
  const tapped = useCallback(
    (page: number, x: number, y: number, aspect: number) => {
      const hit = changeAt(marksOn(all, side, page + 1), x, y, aspect);
      if (!hit) return;
      void Haptics.selectionAsync().catch(() => undefined);
      onView({ side, page, chosen: hit.id });
    },
    [all, side, onView],
  );
  const under = lyingOn(result, side, index + 1);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ alignItems: "center", paddingHorizontal: pageInset, paddingBottom: 8 }}>
        <Segmented
          style={{ width: "100%", maxWidth: 420 }}
          options={[
            { value: "a", label: t("df.a") },
            { value: "b", label: t("df.b") },
          ]}
          value={side}
          onChange={turn}
        />
      </View>
      <View style={{ flex: 1, backgroundColor: c.bgSecondary }} onLayout={(e) => setRoom({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })}>
        {room.w > 0 ? (
          <ZoomPager
            // The other paper has other pages: it starts at its own.
            key={side}
            items={pages}
            index={index}
            onIndex={(page) => onView({ side, page, chosen })}
            width={room.w}
            height={room.h}
            render={(p, i, on) => (
              <MarkedPage
                paper={paper}
                other={papers[OTHER[side]]}
                page={p}
                result={result}
                side={side}
                n={i + 1}
                marks={marksOn(all, side, i + 1)}
                doubtful={doubtful}
                chosen={chosen}
                active={on.active}
                held={held && on.active}
                onHold={setHeld}
                onZoomed={on.onZoomed}
                onTap={(x, y) => tapped(i, x, y, p.width / Math.max(1, p.height))}
                width={room.w}
                height={room.h}
              />
            )}
          />
        ) : null}
        {under ? <HoldPill on={held} onHold={setHeld} title={t(`df.hold.${OTHER[side]}`)} held={t(`df.${OTHER[side]}`)} /> : null}
      </View>
    </View>
  );
}

function MarkedPage({ paper, other, page, result, side, n, marks, doubtful, chosen, active, held, onHold, onZoomed, onTap, width, height }: { paper: Paper; other: Paper; page: PageState; result: Differ; side: Side; n: number; marks: Marked[]; doubtful: ReadonlySet<string>; chosen: string | null; active: boolean; held: boolean; onHold: (on: boolean) => void; onZoomed: (z: boolean) => void; onTap: (x: number, y: number) => void; width: number; height: number }) {
  const { t } = useApp();
  const uri = usePicture(paper, page);
  const thumb = usePicture(paper, page, "thumb");
  const lying = lyingOn(result, side, n);
  const twin = lying ? other.state.pages[lying.page - 1] : undefined;
  const beneath = usePicture(other, active ? twin : undefined);
  const mine = marks.filter((m) => m.change.id === chosen);
  const focus = mine.length > 0 ? { key: `${chosen}`, box: spanOf(mine) } : null;
  const colorOf = (m: Marked): string => (m.change.numbering ? LIGHT_THEME.c.textTertiary : m.change.kind === "moved" ? LIGHT_THEME.c.primary : doubtful.has(m.change.id) ? LIGHT_THEME.c.warning : SIDE_COLOR[m.empty ? OTHER[side] : side]);
  return (
    <ZoomPaper
      uri={uri}
      placeholder={thumb}
      aspect={page.width / Math.max(1, page.height)}
      width={width}
      height={height}
      pad={PAD}
      onTapAt={onTap}
      onHold={lying ? onHold : undefined}
      onZoomed={active ? onZoomed : undefined}
      resetKey={active}
      focus={active ? focus : null}
      seed={page.key}
      sharp={active}
      accessibilityLabel={[t(`df.${side}`), t("common.pageOf", { page: n, total: paper.state.pages.length }), countMarked(marks) === 0 ? t("df.none.page") : t("df.differs", { count: countMarked(marks) })].join(", ")}
      overlay={({ w, h }, view) => (
        <>
          {lying && beneath ? (
            // Always there, so that it is seen at once.
            <Surface pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: w, height: h, overflow: "hidden", backgroundColor: LIGHT_THEME.c.paper, opacity: held ? 1 : 0 }}>
              <Image cachePolicy="memory" source={{ uri: beneath }} contentFit="fill" style={{ position: "absolute", left: lying.left * w, top: lying.top * h, width: lying.width * w, height: lying.height * h }} accessibilityIgnoresInvertColors />
            </Surface>
          ) : null}
          {held ? null : marks.map((m) => <Mark key={`${m.change.id}.${m.n}`} mark={m} color={colorOf(m)} on={m.change.id === chosen} w={w} h={h} view={view} />)}
        </>
      )}
    />
  );
}

const spanOf = (marks: readonly Marked[]): Marked["box"] => marks.reduce<Marked["box"]>((u, m) => [Math.min(u[0], m.box[0]), Math.min(u[1], m.box[1]), Math.max(u[2], m.box[2]), Math.max(u[3], m.box[3])], [1, 1, 0, 0]);

function Mark({ mark: { box, empty }, color, on, w, h, view }: { mark: Marked; color: string; on: boolean; w: number; h: number; view: PaperView }) {
  // The frame stays thin while the page grows under the fingers.
  const thin = useAnimatedStyle(() => ({ borderWidth: (on ? 2 : 1) / Math.max(1, view.s.value) }));
  const at = { left: box[0] * w, top: box[1] * h, width: (box[2] - box[0]) * w, height: (box[3] - box[1]) * h };
  if (empty)
    return (
      <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: w, height: h, opacity: on ? 1 : 0.7 }}>
        <Caret {...at} color={color} scale={on ? 0.7 : 0.55} />
      </View>
    );
  return <Animated.View pointerEvents="none" style={[{ position: "absolute", left: at.left - 2, top: at.top - 1.5, width: at.width + 4, height: at.height + 3, borderRadius: 3, borderColor: alpha(color, on ? 1 : 0.55), backgroundColor: alpha(color, on ? 0.22 : 0.13) }, thin]} />;
}

/** The lines of a sentence that are in view. What is longer ends softly, so that one sees that there is more. */
const LINES = 3;

/** Below the page: the place that is chosen, and the way to the next one. It keeps its height, or ‹ and › would move away under the finger. */
export function PlaceBar({ told, read, view, onView, onAnswer }: { told: Told; /** Words were read from a picture. */ read: boolean; view: View2; onView: (v: View2) => void; onAnswer: (id: string, said: "same" | "other") => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const { fontScale } = useWindowDimensions();
  const where = useWhere();
  const kinds = useKinds();
  const [more, setMore] = useState(false);
  const group = groupOf(told, view.chosen);
  const at = group.findIndex((x) => x.id === view.chosen);
  const change = group[at];
  const high = Math.round(textStyle("callout").lineHeight * fontScale * LINES);
  const go = (to: number) => {
    const x = group[to];
    if (x) onView(viewOf(x, view.side));
  };
  const step = (
    <View style={{ flexDirection: "row", alignItems: "center", marginRight: -8 }}>
      {at < 0 ? null : (
        <>
          <IconButton icon="chevronBack" label={t("df.prev")} size={44} disabled={at === 0} color={c.textSecondary} onPress={() => go(at - 1)} />
          <Txt v="subhead" weight="600" tabular center style={{ minWidth: 44 }}>
            {`${i18n.number(at + 1)} / ${i18n.number(group.length)}`}
          </Txt>
        </>
      )}
      <IconButton icon="chevron" label={t("df.next")} size={44} disabled={at >= group.length - 1} color={c.textSecondary} onPress={() => go(at + 1)} />
    </View>
  );
  return (
    <View style={{ paddingHorizontal: pageInset, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 }}>
        {change ? (
          <>
            <HueTile {...(change.numbering ? NUMBERING_LOOK : KIND_LOOK[change.of])} size={32} />
            <View style={{ flex: 1 }}>
              <Txt v="callout" weight="600" lines={1}>
                {t(change.numbering ? "df.of.numbering" : `df.of.${change.of}`)}
                <Txt v="callout" color={c.textSecondary}>
                  {" "}
                  {t(`df.is.${change.kind}`)}
                </Txt>
              </Txt>
              <Txt v="label" color={c.textTertiary} tabular style={{ fontWeight: "400" }}>
                {where(change)}
              </Txt>
            </View>
          </>
        ) : (
          <Txt v="callout" color={c.textSecondary} style={{ flex: 1 }}>
            {t("df.differs", { count: group.length })}
          </Txt>
        )}
        {step}
      </View>
      <View>
        <ScrollView
          key={change?.id}
          style={{ height: high, flexGrow: 0 }}
          onContentSizeChange={(_w, h) => setMore(h > high + 4)}
          scrollEventThrottle={64}
          onScroll={({ nativeEvent: e }) => setMore(e.contentOffset.y + e.layoutMeasurement.height < e.contentSize.height - 4)}
        >
          {change ? (
            <Sentence change={change} />
          ) : (
            <Txt v="callout" color={c.textTertiary} tabular>
              {kinds(countKinds(group))}
            </Txt>
          )}
        </ScrollView>
        {more ? <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: Math.round(high / LINES), backgroundImage: `linear-gradient(to top, ${c.surface} 10%, ${alpha(c.surface, 0)} 100%)` }} /> : null}
      </View>
      {change && told.doubt.includes(change) ? (
        <View style={{ flexDirection: "row", gap: 10, paddingTop: 4 }}>
          <Button kind="secondary" size="sm" icon="check" title={t("df.doubt.same")} onPress={() => onAnswer(change.id, "same")} style={{ flex: 1, minHeight: 44 }} />
          <Button kind="secondary" size="sm" title={t("df.doubt.other")} onPress={() => onAnswer(change.id, "other")} style={{ flex: 1, minHeight: 44 }} />
        </View>
      ) : read && change && told.sure.includes(change) ? (
        <Button kind="ghost" size="sm" icon="check" title={t("df.doubt.same")} onPress={() => onAnswer(change.id, "same")} style={{ minHeight: 44, marginTop: 4 }} />
      ) : null}
    </View>
  );
}
