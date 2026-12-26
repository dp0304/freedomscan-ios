/** Whose data goes into the form: one row for each card. */
import type { ProfileCard } from "@freedomscan/schema";
import { useApp } from "../../state/app.tsx";
import { ListRow, Sheet } from "../kit.tsx";

export function WhoseSheet({ visible, cards, onClose, onPick, onNew }: { visible: boolean; cards: readonly ProfileCard[]; onClose: () => void; onPick: (c: ProfileCard) => void; onNew: () => void }) {
  const { t } = useApp();
  return (
    <Sheet visible={visible} onClose={onClose} title={t("ff.whose")} closeLabel={t("common.close")}>
      {cards.map((c) => (
        <ListRow key={c.id} icon="me" title={c.displayName || t(`dc.r.${c.relation}`)} subtitle={c.displayName ? t(`dc.r.${c.relation}`) : undefined} onPress={() => onPick(c)} />
      ))}
      <ListRow icon="personAdd" title={t("dc.new")} onPress={onNew} />
    </Sheet>
  );
}
