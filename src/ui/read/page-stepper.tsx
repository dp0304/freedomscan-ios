/** ‹ 2 / 5 ›: one page further, or all of them to choose from. */
import { useState } from "react";
import { View } from "react-native";
import type { PageState } from "../../native/docs.ts";
import { useApp } from "../../state/app.tsx";
import { IconButton, Sheet, Txt } from "../kit.tsx";
import { PageGrid } from "../page-choice.tsx";
import { Press } from "../press.tsx";
import { pageInset, useTheme } from "../theme.ts";

export function PageStepper({ docId, pages, at, onPage }: { docId: string; pages: readonly PageState[]; at: number; onPage: (index: number) => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <IconButton icon="chevronBack" label={t("rd.page.prev")} size={44} disabled={at === 0} color={c.textSecondary} onPress={() => onPage(at - 1)} />
      <Press accessibilityRole="button" accessibilityLabel={`${t("common.pageOf", { page: at + 1, total: pages.length })}, ${t("rd.page.pick")}`} onPress={() => setOpen(true)} style={{ minWidth: 40, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
        <Txt v="subhead" weight="600" tabular>
          {`${at + 1} / ${pages.length}`}
        </Txt>
      </Press>
      <IconButton icon="chevron" label={t("rd.page.next")} size={44} disabled={at === pages.length - 1} color={c.textSecondary} onPress={() => onPage(at + 1)} />
      <Sheet visible={open} onClose={() => setOpen(false)} title={t("rd.page.pick")} closeLabel={t("common.close")}>
        <View style={{ height: 420, marginHorizontal: -pageInset }}>
          <PageGrid docId={docId} pages={pages} chosen={new Set(pages[at] ? [pages[at].key] : [])} onToggle={(k) => (setOpen(false), onPage(pages.findIndex((p) => p.key === k)))} />
        </View>
      </Sheet>
    </View>
  );
}
