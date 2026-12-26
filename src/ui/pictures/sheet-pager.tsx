/** Finished sheets of paper to look at: side by side, each can be zoomed. */
import { View } from "react-native";
import { ZoomPager, ZoomPaper } from "../zoom.tsx";

export interface SheetPicture {
  /** Null: not drawn yet. */
  uri: string | null;
  width: number;
  height: number;
}

export function SheetPager({ pages, at, onAt, width, height, pad = 18, onTapAt }: { pages: readonly SheetPicture[]; at: number; onAt: (i: number) => void; width: number; height: number; pad?: number; /** A tap on a page, as fractions of it. */ onTapAt?: (page: number, x: number, y: number) => void }) {
  if (pages.length === 0) return null;
  return (
    <View style={{ width, height }}>
      <ZoomPager
        // Pages keep their place while their picture is made anew: no jump, no flash.
        items={pages.map((p, i) => ({ key: String(i), ...p }))}
        index={at}
        onIndex={onAt}
        width={width}
        height={height}
        render={(p, i, more) => <ZoomPaper uri={p.uri} aspect={p.width / p.height} width={width} height={height} pad={{ top: pad, bottom: pad, left: pad + 8, right: pad + 8 }} seed={`sheet${i}`} onZoomed={more.onZoomed} resetKey={more.active} onTapAt={onTapAt ? (x, y) => onTapAt(i, x, y) : undefined} />}
      />
    </View>
  );
}
