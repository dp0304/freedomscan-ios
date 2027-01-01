/**
 * The looks a page can have, as small pictures of this very page: in a row below the page, or in
 * rows of four beside it. The chosen one is outlined and scrolls into view. Always dark.
 */
import type { FilterMode } from "@freedomscan/imaging";
import type { CaptureMode } from "@freedomscan/schema";
import { useEffect, useRef, useState } from "react";
import { Image, ScrollView, View, type ScrollViewInstance } from "react-native";
import { looksWith } from "../../lib/looks.ts";
import type { SessionOptions, SessionPage } from "../../lib/session.ts";
import { filterMini } from "../../native/capture.ts";
import { darkSurface } from "../dark.tsx";
import { Text } from "../ground.tsx";
import { Press } from "../press.tsx";
import { alpha, camera, DARK_THEME, isCjkText, onCamera, textStyle } from "../theme.ts";

const TILE_W = 58;
const TILE_H = 74;
const STEP = TILE_W + 6 + 6;
const EDGE = 13;
const ACROSS = 4;
/** Below a picture: the gap, the name, the room to the next row. */
const NAME_H = 5 + 17 + 10;

/** The latest pictures, a few pages' worth: the looks go away while a page is adjusted or the pages are sorted, and come back at once. */
const KEEP = 120;
const latest = new Map<string, string>();
function keep(key: string, uri: string): void {
  latest.delete(key);
  latest.set(key, uri);
  for (const old of latest.keys()) {
    if (latest.size <= KEEP) break;
    latest.delete(old);
  }
}

export function FilterStrip({
  mode,
  options,
  page,
  variant,
  value,
  label,
  grid,
  onChange,
}: {
  mode: CaptureMode;
  options: SessionOptions;
  page: SessionPage;
  variant: "main" | "blank";
  value: FilterMode;
  label: (f: FilterMode) => string;
  /** Beside the page: so wide is the place for the looks. */
  grid?: number;
  onChange: (f: FilterMode) => void;
}) {
  const [minis, setMinis] = useState<Record<string, string>>({});
  /** What is seen of them at once: across in the row, down in the grid. */
  const [room, setRoom] = useState(0);
  const list = useRef<ScrollViewInstance>(null);
  const placed = useRef(false);
  const ready = page.status === "ready";
  const looks = looksWith(value);
  const at = looks.indexOf(value);
  const tileW = grid ? Math.floor((grid - EDGE * 2 - 6 * (ACROSS - 1)) / ACROSS) - 6 : TILE_W;
  const tileH = grid ? Math.round((tileW * TILE_H) / TILE_W) : TILE_H;

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void (async () => {
      // The ones in view first.
      const order = [...looks].sort((a, b) => Math.abs(looks.indexOf(a) - at) - Math.abs(looks.indexOf(b) - at));
      for (const f of order) {
        try {
          const uri = await filterMini(mode, options, page, f, variant);
          if (cancelled) return;
          const key = `${page.id}|${variant}|${f}`;
          keep(key, uri);
          setMinis((m) => (m[key] === uri ? m : { ...m, [key]: uri }));
        } catch {
          // A missing miniature shows the plain tile.
        }
        // Touches come first.
        await new Promise((r) => setTimeout(r, 0));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, page.id, page.outputUri, variant, options.handwriting]);

  // Another page or another look: bring its tile into the middle.
  useEffect(() => {
    if (room === 0) return;
    const rowH = tileH + 6 + NAME_H;
    if (grid) list.current?.scrollTo({ y: Math.max(0, Math.floor(at / ACROSS) * rowH + rowH / 2 - room / 2), animated: placed.current });
    else list.current?.scrollTo({ x: Math.max(0, EDGE + at * STEP + STEP / 2 - room / 2), animated: placed.current });
    placed.current = true;
  }, [at, room, page.id]);

  const c = DARK_THEME.c;
  return (
    <ScrollView
      ref={list}
      horizontal={!grid}
      showsHorizontalScrollIndicator={false}
      accessibilityRole="radiogroup"
      onLayout={(e) => setRoom(grid ? e.nativeEvent.layout.height : e.nativeEvent.layout.width)}
      style={grid ? { flex: 1 } : { flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: EDGE, ...(grid ? { flexDirection: "row", flexWrap: "wrap", rowGap: 10, paddingBottom: 10 } : null) }}
    >
      {looks.map((f) => {
        const on = f === value;
        const key = `${page.id}|${variant}|${f}`;
        const uri = minis[key] ?? latest.get(key);
        return (
          <Press
            key={f}
            accessibilityRole="radio"
            accessibilityLabel={label(f)}
            accessibilityState={{ checked: on }}
            onPress={() => onChange(f)}
            ripple={false}
            scaleOnAndroid
            style={{ width: tileW + 6, alignItems: "center", gap: 5 }}
          >
            <View style={{ width: tileW + 6, height: tileH + 6, borderRadius: 12, borderWidth: 2, borderColor: on ? camera.frameLocked : "transparent", alignItems: "center", justifyContent: "center" }}>
              <View style={{ width: tileW - 2, height: tileH - 2, borderRadius: 8, overflow: "hidden", backgroundColor: darkSurface }}>
                {uri ? <Image source={{ uri }} style={{ width: tileW - 2, height: tileH - 2 }} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
              </View>
            </View>
            <Text
              numberOfLines={1}
              style={[textStyle("label"), { width: tileW + (grid ? 6 : 14), textAlign: "center", fontSize: 11.5, lineHeight: isCjkText() ? 17 : 15, letterSpacing: 0, color: on ? c.primaryText : alpha(onCamera, 0.74), fontWeight: on ? "600" : "400" }]}
            >
              {label(f)}
            </Text>
          </Press>
        );
      })}
    </ScrollView>
  );
}
