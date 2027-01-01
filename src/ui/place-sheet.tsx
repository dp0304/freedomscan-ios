/** Where something stands in the document: the piece of the page with the words marked, and the way there. */
import type { Box } from "@freedomscan/schema";
import { router } from "expo-router";
import { useWindowDimensions } from "react-native";
import type { DocState } from "../native/docs.ts";
import { useApp } from "../state/app.tsx";
import { Button, Sheet, Txt } from "./kit.tsx";
import { PageCrop } from "./page-crop.tsx";
import { View } from "./ground.tsx";
import { useTheme } from "./theme.ts";

export interface Place {
  /** 1-based. */
  page: number;
  boxes: readonly Box[];
  /** Shown under the picture. */
  quote?: string;
}

export function PlaceSheet({ docId, state, place, onClose }: { docId: string; state: DocState; place: Place | null; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const page = place ? state.pages[place.page - 1] : undefined;
  return (
    <Sheet
      visible={place !== null}
      onClose={onClose}
      title={place ? t("aix.page", { page: place.page }) : ""}
      closeLabel={t("common.close")}
      footer={
        page ? (
          <Button
            kind="secondary"
            icon="externalLink"
            title={t("aix.ask.open")}
            onPress={() => {
              onClose();
              router.push(`/doc/${docId}/view?page=${page.key}` as never);
            }}
          />
        ) : null
      }
    >
      {place && page ? <PageCrop docId={docId} page={page} boxes={place.boxes} width={Math.min(width, 640) - 40} maxHeight={300} label={place.quote} /> : null}
      {place?.quote ? (
        <View style={{ borderLeftWidth: 3, borderLeftColor: c.primary, paddingLeft: 12, paddingVertical: 2 }}>
          <Txt v="callout" color={c.textSecondary} lines={6} selectable>
            {place.quote}
          </Txt>
        </View>
      ) : null}
    </Sheet>
  );
}
