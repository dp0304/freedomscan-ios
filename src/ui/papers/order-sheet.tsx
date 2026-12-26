/** The sections of a résumé from top to bottom; two arrows put one somewhere else in its column. */
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useApp } from "../../state/app.tsx";
import { Button, IconButton, Sheet, Txt } from "../kit.tsx";
import { useTheme } from "../theme.ts";

type Column = readonly { id: string; label: string }[];
/** The work comes first and stands on the right. */
const SIDES = ["aix.cv.col.right", "aix.cv.col.left"] as const;

export function OrderSheet({ visible, columns, onDone, onClose }: { visible: boolean; columns: readonly Column[]; onDone: (ids: string[]) => void; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [list, setList] = useState(columns);
  useEffect(() => {
    if (visible) setList(columns);
  }, [visible]);
  const swap = (n: number, i: number, k: number) => {
    const next = [...(list[n] ?? [])];
    const [a, b] = [next[i], next[k]];
    if (!a || !b) return;
    next[i] = b;
    next[k] = a;
    setList(list.map((x, j) => (j === n ? next : x)));
  };
  const done = () => {
    onClose();
    const ids = (x: readonly Column[]) => x.flat().map((s) => s.id);
    if (ids(list).join() !== ids(columns).join()) onDone(ids(list));
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("aix.cv.order")} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={done} />}>
      <View style={{ gap: 18 }}>
        {list.map((column, n) => (
          <View key={n}>
            {list.length > 1 ? (
              <Txt v="footnote" color={c.textTertiary} header style={{ paddingBottom: 2 }}>
                {t(SIDES[n === 0 ? 0 : 1])}
              </Txt>
            ) : null}
            {column.map((s, i) => (
              <View key={s.id} style={{ minHeight: 54, flexDirection: "row", alignItems: "center", gap: 4, borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: c.border }}>
                <Txt v="body" lines={1} style={{ flex: 1 }}>
                  {s.label}
                </Txt>
                <IconButton icon="moveUp" size={46} label={`${t("aix.cv.up")}, ${s.label}`} disabled={i === 0} onPress={() => swap(n, i, i - 1)} />
                <IconButton icon="moveDown" size={46} label={`${t("aix.cv.down")}, ${s.label}`} disabled={i === column.length - 1} onPress={() => swap(n, i, i + 1)} />
              </View>
            ))}
          </View>
        ))}
      </View>
    </Sheet>
  );
}
