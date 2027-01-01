/** In front of everything while the library can't be used: it could not be opened, or its list of documents is being made anew. */
import { View } from "react-native";
import { useMending } from "../native/open-docs.ts";
import { useApp } from "../state/app.tsx";
import { Button, Txt } from "./kit.tsx";
import { BrandTile } from "./paper.tsx";
import { ProgressBar } from "./progress.tsx";
import { useTheme } from "./theme.ts";

export function LibraryNotice() {
  const { t, reopen } = useApp();
  const mending = useMending();
  const { c, fx } = useTheme();
  if (!mending && !reopen) return null;
  return (
    <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.bg, backgroundImage: fx.canvas, alignItems: "center", justifyContent: "center", gap: 12, padding: 32 }}>
      <BrandTile size={72} glow />
      <Txt v="title" center style={{ marginTop: 16 }}>
        {t(mending ? "m.library.mending" : "m.library.closed.title")}
      </Txt>
      {mending ? (
        <>
          <ProgressBar value={mending.total > 0 ? mending.done / mending.total : null} width={240} />
          <Txt v="subhead" color={c.textSecondary} center tabular>
            {mending.total > 0 ? t("m.library.mendingOf", mending) : " "}
          </Txt>
        </>
      ) : (
        <>
          <Txt v="body" color={c.textSecondary} center style={{ maxWidth: 360 }}>
            {t("m.library.closed")}
          </Txt>
          <Button title={t("lk.retry")} onPress={reopen!} style={{ marginTop: 16, width: "100%", maxWidth: 320 }} />
        </>
      )}
    </View>
  );
}
