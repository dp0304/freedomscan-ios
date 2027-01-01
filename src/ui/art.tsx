/**
 * Illustrated tools: the colour icons and scenes of @freedomscan/ui/art, and the grids and cards
 * built from them (home, toolbox, AI page, camera sheet, document menu).
 */
import { iconArt, sceneArt, sceneAspect, type IconArt, type SceneArt } from "@freedomscan/ui/art/native";
import { hue, type HueName } from "@freedomscan/ui/tokens";
import { Image } from "expo-image";
import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { wordScale } from "../lib/even-lines.ts";
import { tool, type SceneTool, type ToolId, type ToolRow } from "../lib/tools.ts";
import { useApp } from "../state/app.tsx";
import { Surface } from "./ground.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Txt } from "./kit.tsx";
import { openTool } from "./navigate.ts";
import { Press } from "./press.tsx";
import { isCjkText, lighter, onHue, radius, useTheme, type Scheme } from "./theme.ts";

export function ArtIcon({ name, size = 44, style }: { name: IconArt; size?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ width: size, height: size }, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={iconArt[name]} style={{ width: size, height: size }} contentFit="contain" cachePolicy="memory" />
    </View>
  );
}

export function Scene({ name, width, style, opacity }: { name: SceneArt; width: number; style?: StyleProp<ViewStyle>; opacity?: number }) {
  const h = width / sceneAspect[name];
  return (
    <View style={[{ width, height: h, opacity }, style]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={sceneArt[name]} style={{ width, height: h }} contentFit="contain" cachePolicy="memory" />
    </View>
  );
}

/** The card colours of a hue in the current scheme. */
/** `glyph`: a mark, a dot or a bar that has nothing but its colour. The deep tones are gone on a dark card, so it is the soft one there. */
export const hueGlyph = (name: HueName, scheme: Scheme): string => (scheme === "dark" ? hue[name].soft : hue[name].main);

export function useHue(name: HueName): { tint: string; tint2: string; text: string; soft: string; main: string; deep: string; glyph: string; css: string } {
  const { scheme, ground } = useTheme();
  const h = hue[name];
  // The tints are made for white. On the pale green of a screen they are a step lighter, or a card would melt into it.
  const lift = scheme === "light" && ground === "canvas";
  const s = lift ? { ...h.light, tint: lighter(h.light.tint, 0.6), tint2: lighter(h.light.tint2, 0.3) } : h[scheme];
  return { ...s, soft: h.soft, main: h.main, deep: h.deep, glyph: lift ? h.deep : hueGlyph(name, scheme), css: `linear-gradient(150deg, ${s.tint} 0%, ${s.tint2} 100%)` };
}

/** Solid colour tile with a white glyph: settings and lists that are not tools. */
export function HueTile({ icon, hue: name, size = 32 }: { icon: IconName; hue: HueName; size?: number }) {
  const h = hue[name];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.32),
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: h.main,
        backgroundImage: `linear-gradient(160deg, ${h.main} 0%, ${h.deep} 130%)`,
      }}
    >
      <Icon name={icon} size={Math.round(size * 0.6)} color={onHue} filled />
    </View>
  );
}

/** A tile is a quarter of a narrow phone wide. */
const labelScale = (name: string): number => wordScale(name, 12.5, 74);

/** Icon with its name below: grids of tools. */
export function ToolTile({ id, size = 46, label, onPress, style, color, maxScale }: { id: ToolId; size?: number; label?: string; onPress?: () => void; style?: StyleProp<ViewStyle>; color?: string; maxScale?: number }) {
  const { t } = useApp();
  const { c } = useTheme();
  const name = label ?? t(`tool2.${id}`);
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={name}
      onPress={onPress ?? (() => openTool(id))}
      ripple={false}
      scaleOnAndroid
      style={[{ alignItems: "center", gap: 7, paddingVertical: 4 }, style]}
    >
      <ArtIcon name={id} size={size} />
      <Txt v="label" center lines={2} color={color ?? c.text} maxScale={maxScale ?? labelScale(name)} style={{ fontSize: 12.5, lineHeight: isCjkText() ? 17 : 16, paddingHorizontal: 2, letterSpacing: 0 }}>
        {name}
      </Txt>
    </Press>
  );
}

export function ToolGrid({ tools, columns = 4, size, gap = 14, onTool, color }: { tools: readonly ToolId[]; columns?: number; size?: number; gap?: number; onTool?: (id: ToolId) => void; color?: string }) {
  const { t } = useApp();
  const rows: ToolId[][] = [];
  for (let i = 0; i < tools.length; i += columns) rows.push(tools.slice(i, i + columns));
  // The longest word decides for all of them: names of several sizes beside each other look like a mistake.
  const maxScale = Math.min(...tools.map((id) => labelScale(t(`tool2.${id}`))));
  return (
    <View style={{ gap }}>
      {rows.map((row) => (
        <View key={row.join()} style={{ flexDirection: "row" }}>
          {row.map((id) => (
            <ToolTile key={id} id={id} size={size} color={color} maxScale={maxScale} style={{ flex: 1 }} onPress={onTool ? () => onTool(id) : undefined} />
          ))}
          {row.length < columns ? <View style={{ flex: columns - row.length }} /> : null}
        </View>
      ))}
    </View>
  );
}

const GAP = 10;
const WIDE_H = 78;
const TALL_H = WIDE_H * 2 + GAP;
const THIRD_H = 134;

type Shape = "tall" | "wide" | "third";

/** Toolbox card: the tool's name and a picture of what comes out. */
function SceneCard({ item, shape, width }: { item: SceneTool; shape: Shape; width: number }) {
  const { t } = useApp();
  const { c, scheme } = useTheme();
  const def = tool(item.id);
  const tone = useHue(def.hue);
  const name = t(`tool2.${item.id}`);
  const h = shape === "tall" ? TALL_H : shape === "wide" ? WIDE_H : THIRD_H;
  const aspect = sceneAspect[item.scene];
  // Flat cards: the name gets five CJK characters on one line (75 px at 15) beside the picture.
  const artW = shape === "wide" ? Math.min(WIDE_H * aspect, width - 14 - 79) : Math.min(width, shape === "tall" ? 196 : 122);
  return (
    <Press ground="surface"
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${t(`tool2.${item.id}.d`)}`}
      onPress={() => openTool(item.id)}
      style={{ width, height: h, borderRadius: radius.card, overflow: "hidden", backgroundColor: tone.tint, backgroundImage: tone.css }}
    >
      <Scene
        name={item.scene}
        width={artW}
        opacity={scheme === "dark" ? 0.94 : 1}
        style={shape === "wide" ? { position: "absolute", right: 0, bottom: 0 } : { position: "absolute", left: (width - artW) / 2, bottom: 0 }}
      />
      <Txt
        v="subhead"
        weight="600"
        lines={shape === "wide" ? 3 : 2}
        color={c.text}
        style={[{ fontSize: 15, lineHeight: isCjkText() ? 21 : 19, position: "absolute", left: 14, top: shape === "wide" ? 12 : 13 }, shape === "wide" ? { width: width - artW - 14 } : { right: 12 }]}
      >
        {name}
      </Txt>
    </Press>
  );
}

/** One row of the toolbox. */
export function ToolboxRow({ row, width }: { row: ToolRow; width: number }) {
  const half = (width - GAP) / 2;
  switch (row.row) {
    case "tall":
    case "wide":
      return (
        <View style={{ flexDirection: "row", gap: GAP }}>
          {row.tools.map((x) => (
            <SceneCard key={x.id} item={x} shape={row.row} width={half} />
          ))}
        </View>
      );
    case "third":
      return (
        <View style={{ flexDirection: "row", gap: GAP }}>
          {row.tools.map((x) => (
            <SceneCard key={x.id} item={x} shape="third" width={(width - GAP * 2) / 3} />
          ))}
        </View>
      );
    case "tall-left":
    case "tall-right": {
      const tall = <SceneCard item={row.tall} shape="tall" width={half} />;
      const stack = (
        <View style={{ gap: GAP }}>
          {row.wide.map((x) => (
            <SceneCard key={x.id} item={x} shape="wide" width={half} />
          ))}
        </View>
      );
      return (
        <View style={{ flexDirection: "row", gap: GAP }}>
          {row.row === "tall-left" ? tall : stack}
          {row.row === "tall-left" ? stack : tall}
        </View>
      );
    }
    case "icons":
      return (
        <Panel style={{ paddingVertical: 14, paddingHorizontal: 6 }}>
          <ToolGrid tools={row.tools} size={42} />
        </Panel>
      );
  }
}

/** White card with the v2 radius: home panel, grids, lists. */
export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c, shadow } = useTheme();
  return (
    <Surface style={[{ backgroundColor: c.surface, borderRadius: radius.card, boxShadow: shadow.sm }, style]}>
      {children}
    </Surface>
  );
}

/** Section title of the v2 screens, with an optional link. */
export function SectionTitle({ title, link, onLink, right }: { title: string; link?: string; onLink?: () => void; right?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 28, marginBottom: 10, paddingHorizontal: 2 }}>
      <Txt v="headline" header style={{ flex: 1, fontSize: 19, lineHeight: isCjkText() ? 27 : 25 }}>
        {title}
      </Txt>
      {right}
      {link ? (
        <Press accessibilityRole="button" accessibilityLabel={link} onPress={onLink} hitSlop={12} ripple={false} scaleOnAndroid style={{ paddingVertical: 4, paddingLeft: 12 }}>
          <Txt v="subhead" color={c.textSecondary}>
            {link}
          </Txt>
        </Press>
      ) : null}
    </View>
  );
}
