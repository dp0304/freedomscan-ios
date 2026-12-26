import { router } from "expo-router";
import { View } from "react-native";
import { reachable } from "../../lib/network.ts";
import { isServerKind } from "../../lib/sync/targets.ts";
import { useNews } from "../../native/news.ts";
import { useWaiting } from "../../native/requests.ts";
import { useApp } from "../../state/app.tsx";
import { IconButton, Txt } from "../kit.tsx";
import { useTheme } from "../theme.ts";

/** The bell, with how many wait: only with a server of one's own, since nothing else has anything to tell. */
export function NewsBell() {
  const { t, settings } = useApp();
  const { c } = useTheme();
  const { lines } = useNews();
  const count = (lines?.filter((l) => l.fresh).length ?? 0) + useWaiting();
  if (!isServerKind(reachable(settings)?.kind)) return null;
  return (
    <View>
      <IconButton icon="bell" label={count > 0 ? `${t("nw.title")}, ${t("nw.count", { count })}` : t("nw.title")} onPress={() => router.push("/news" as never)} />
      {count > 0 ? (
        <View pointerEvents="none" style={{ position: "absolute", right: 0, top: 0, minWidth: 19, minHeight: 19, borderRadius: 10, borderWidth: 2, borderColor: c.bg, paddingHorizontal: 3, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
          <Txt v="caption" tabular color={c.onPrimary} style={{ fontSize: 11, lineHeight: 15, letterSpacing: 0, fontWeight: "600" }}>
            {count > 99 ? "99+" : String(count)}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}
