/** A PDF that opens only with a password. The document in the library stays as it is. */
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { SHORTEST, strengthOf, type Strength } from "../../../src/lib/password.ts";
import { MIME, type OutFile } from "../../../src/native/deliver.ts";
import { docs } from "../../../src/native/docs.ts";
import { useApp } from "../../../src/state/app.tsx";
import { useDocument, usePageUri } from "../../../src/state/docs.ts";
import { useHue } from "../../../src/ui/art.tsx";
import { useDelivery } from "../../../src/ui/deliver.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { Canvas, Surface } from "../../../src/ui/ground.tsx";
import { Icon } from "../../../src/ui/icons.tsx";
import { Button, EmptyState, TextField, Txt, useKeyboardHeight } from "../../../src/ui/kit.tsx";
import { useJob } from "../../../src/ui/pictures/use-render.ts";
import { PaperThumb } from "../../../src/ui/paper.tsx";
import { onBrand, radius, useTheme } from "../../../src/ui/theme.ts";
import { ToolScreen } from "../../../src/ui/tool.tsx";
import { useMade } from "../../../src/ui/use-made.ts";

const LEVEL: Record<Strength, number> = { weak: 1, fair: 2, strong: 3 };

export default function Encrypt() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useApp();
  const { c, shadow } = useTheme();
  const tone = useHue("violet");
  const open = useDocument(id);
  const cover = usePageUri(id, open?.state.pages[0], "thumb");
  const delivery = useDelivery(open?.doc);
  const job = useJob();
  const made = useMade<OutFile>();
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const keyboard = useKeyboardHeight();
  const title = open?.doc.title ?? "";
  const short = [...password].length < SHORTEST;
  const strength = strengthOf(password);
  const color = { weak: c.danger, fair: c.warning, strong: c.success }[strength];

  const run = (what: "share" | "folder") => {
    setTried(true);
    if (short || !open) return;
    void job
      .run(what, async () => {
        const file = await made(`${open.state.rev}|${password}`, async () => {
          const f = await docs.encrypt(id, password);
          return { uri: f.uri, name: f.name, mime: MIME.pdf };
        });
        await (what === "share" ? delivery.share([file]) : delivery.save([file]));
      })
      .catch((e: unknown) => toastError(t, e, title));
  };

  if (open === null)
    return (
      <ToolScreen title={t("tool2.encrypt")}>
        <EmptyState icon="doc" title={t("er.gone")} />
      </ToolScreen>
    );
  return (
    <Canvas style={{ paddingBottom: keyboard }}>
      <ToolScreen
        title={t("tool2.encrypt")}
        subtitle={title}
        gap={20}
        bar={
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="secondary" icon="folder" title={t("cv.folder")} loading={job.running === "folder"} disabled={job.running !== null} onPress={() => run("folder")} />
            <Button kind="hero" icon="share" title={t("cv.lock.share")} loading={job.running === "share"} disabled={job.running !== null} onPress={() => run("share")} style={{ flex: 1 }} />
          </View>
        }
      >
        <Surface style={{ height: keyboard > 0 ? 148 : 236, borderRadius: radius.card, backgroundColor: tone.tint, backgroundImage: tone.css, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          <View>
            <PaperThumb uri={cover} width={140} maxHeight={keyboard > 0 ? 112 : 180} seed={id} dim={false} />
            <View style={{ position: "absolute", right: -16, bottom: -10, width: 46, height: 46, borderRadius: 23, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", boxShadow: shadow.md }}>
              <Icon name="lock" size={24} color={onBrand} filled />
            </View>
          </View>
        </Surface>
        <View style={{ gap: 10 }}>
          <TextField
            label={t("cv.lock.password")}
            value={password}
            onChangeText={setPassword}
            secure
            revealLabel={t("cv.lock.show")}
            autoCapitalize="none"
            autoCorrect={false}
            error={tried && short ? t("cv.lock.short", { count: SHORTEST }) : null}
            returnKeyType="done"
          />
          {!short ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, minHeight: 20 }} accessible accessibilityLabel={t(`cv.lock.${strength}`)} accessibilityLiveRegion="polite">
              {[1, 2, 3].map((n) => (
                <View key={n} style={{ width: 30, height: 5, borderRadius: 3, backgroundColor: n <= LEVEL[strength] ? color : c.border }} />
              ))}
              <Txt v="footnote" color={color} style={{ marginLeft: 6, fontWeight: "600" }}>
                {t(`cv.lock.${strength}`)}
              </Txt>
            </View>
          ) : null}
          <Txt v="footnote" color={c.textSecondary}>
            {t("cv.lock.hint")}
          </Txt>
        </View>
      </ToolScreen>
      {delivery.sheet}
    </Canvas>
  );
}
