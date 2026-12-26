/**
 * Room on wide windows: a tablet, an unfolded phone. Android lets no app hold on to portrait there, and a row of text
 * or a button as wide as the table is hard to use. What is read stays in a column in the middle, pages side by side
 * get more of the width. What scrolls still goes from edge to edge, so that thumbs at the edges move it.
 *
 * On a phone the column is the window: `side` is 0 and nothing changes.
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useWindowDimensions } from "react-native";

/** The widest a screen gets, margins included: rows, cards and text; grids of pages. */
export const TEXT_COLUMN = 760;
export const PAGE_COLUMN = 1160;
/** The widest a sheet and what stands in it get, and a button at the bottom of a screen. */
export const SHEET_COLUMN = 640;
export const BUTTON_COLUMN = 520;

export interface Column {
  /** Margins included. */
  width: number;
  /** What stays free on either side of it. */
  side: number;
  /** The whole window (in a sheet: the sheet). */
  window: number;
  height: number;
  fontScale: number;
}

const Limit = createContext<{ max: number; framed: boolean }>({ max: TEXT_COLUMN, framed: false });

/** Another width for what is inside. `framed`: it stands in a frame that is no wider than this already (a sheet). */
export function ColumnLimit({ max, framed = false, children }: { max: number; framed?: boolean; children: ReactNode }) {
  const value = useMemo(() => ({ max, framed }), [max, framed]);
  return <Limit.Provider value={value}>{children}</Limit.Provider>;
}

export function useColumn(): Column {
  const { max, framed } = useContext(Limit);
  const { width: window, height, fontScale } = useWindowDimensions();
  const width = Math.min(window, max);
  return { width, side: framed ? 0 : (window - width) / 2, window: framed ? width : window, height, fontScale };
}

/** How wide the options of a picture get beside it. */
export const BESIDE_COLUMN = 372;

/** A large window that lies down: what belongs to a picture stands beside it, not in the little height below it. */
export function useBeside(): boolean {
  const { width, height } = useWindowDimensions();
  return width >= 840 && width > height * 1.1;
}

/** As many cells side by side as fit without one getting narrower than `least`; never fewer than `few`. */
export const columnsIn = (room: number, least: number, gap: number, few = 2): number => Math.max(few, Math.floor((room + gap) / (least + gap)));
