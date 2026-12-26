/** One of the answers a list of a PDF form offers. */
import { useEffect, useState } from "react";
import { useApp } from "../../state/app.tsx";
import { ListRow, OptionList, SearchField, Sheet, Txt } from "../kit.tsx";
import { useTheme } from "../theme.ts";

/** Longer lists (countries) are searched. */
const LONG = 12;

export function ListSheet({ visible, title, options, value, onClose, onPick }: { visible: boolean; title: string; options: readonly string[]; value: string; onClose: () => void; onPick: (v: string) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [search, setSearch] = useState("");
  useEffect(() => {
    if (visible) setSearch("");
  }, [visible]);
  const real = options.filter((o) => o.trim() !== "");
  const wanted = search.trim().toLowerCase();
  const shown = wanted ? real.filter((o) => o.toLowerCase().includes(wanted)) : real;
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")}>
      {real.length > LONG ? <SearchField value={search} onChangeText={setSearch} placeholder={t("ff.list.search")} label={t("ff.list.search")} /> : null}
      {shown.length > 0 ? <OptionList options={shown.map((o) => ({ value: o, label: o }))} value={value} onChange={onPick} /> : <Txt v="callout" color={c.textSecondary} style={{ paddingVertical: 16, textAlign: "center" }}>{t("ff.list.none")}</Txt>}
      {value ? <ListRow icon="close" title={t("ff.clear")} onPress={() => onPick("")} /> : null}
    </Sheet>
  );
}
