/** One question of a picture: the frame snaps to what was found, and can be moved. Dark, like the camera it comes from. */
import type { Box } from "@freedomscan/schema";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { likeliest } from "../../lib/study/frames.ts";
import { questionBlocks } from "../../lib/study/questions.ts";
import { readPicture } from "../../native/docs.ts";
import { engine, isCancelled } from "../../native/engine/index.ts";
import type { Picture } from "../../native/mistakes.ts";
import { corePage } from "../../native/organize.ts";
import { useApp } from "../../state/app.tsx";
import { DarkScreen, DarkTopBar } from "../dark.tsx";
import { toastError } from "../errors.ts";
import { FramePicker, type PickFrame } from "../frame-picker.tsx";
import { Button, IconButton } from "../kit.tsx";
import { onCamera } from "../theme.ts";

/** Where people hold the question when nothing is found: the middle. */
const MIDDLE: Box = [0.05, 0.3, 0.95, 0.62];
const FRAME = "frame";

export function Framing({ uri, initial, title, action, againLabel, onBack, onAgain, onDone }: { uri: string; initial?: Box | null; title: string; action: string; againLabel?: string; onBack: () => void; onAgain?: () => void; onDone: (photo: Picture, box: Box) => void }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const [photo, setPhoto] = useState<Picture | null>(null);
  const [found, setFound] = useState<PickFrame[]>([]);
  const [box, setBox] = useState<Box>(initial ?? MIDDLE);
  const touched = useRef(initial !== null && initial !== undefined);
  const change = (b: Box) => {
    touched.current = true;
    setBox(b);
  };

  useEffect(() => {
    const stop = new AbortController();
    const take = (frames: PickFrame[]) => {
      if (stop.signal.aborted || frames.length === 0) return;
      setFound(frames);
      const best = frames[likeliest(frames.map((f) => f.box))];
      if (best && !touched.current) setBox(best.box);
    };
    void (async () => {
      try {
        const r = await engine.call("study.blocks", { uri }, { signal: stop.signal });
        if (stop.signal.aborted) return;
        setPhoto({ uri, width: r.width, height: r.height });
        take(r.blocks.map((b, i) => ({ id: `ink-${i}`, box: b })));
        // The numbers of the questions, once the text is read.
        const text = await readPicture(uri, { signal: stop.signal }).catch(() => null);
        const blocks = text ? questionBlocks(corePage(text, 1).lines) : [];
        take(blocks.map((b, i) => ({ id: `text-${i}`, box: b.box, ...(b.number ? { label: b.number } : {}) })));
      } catch (e) {
        if (isCancelled(e) || stop.signal.aborted) return;
        toastError(t, e);
        onBack();
      }
    })();
    return () => stop.abort();
  }, [uri]);

  const same = (a: Box) => a.every((v, i) => Math.abs(v - box[i]!) < 0.004);
  return (
    <DarkScreen>
      <DarkTopBar title={title} subtitle={t("aix.solve.frame.d")} left={<IconButton size={44} icon="back" label={t("common.back")} color={onCamera} onPress={onBack} />} />
      <View style={{ flex: 1 }}>
        {photo ? (
          <FramePicker
            single
            photo={photo}
            frames={[...found.filter((f) => !same(f.box)), { id: FRAME, box }]}
            active={FRAME}
            onPick={(id) => {
              const f = found.find((x) => x.id === id);
              if (f) change(f.box);
            }}
            onFrame={(_id, b) => change(b)}
            onDraw={change}
            label={t("aix.solve.take")}
          />
        ) : (
          <Image source={{ uri }} style={{ flex: 1, margin: 18 }} contentFit="contain" />
        )}
      </View>
      <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 12) + 4 }}>
        {onAgain ? <Button kind="secondary" icon="retake" title={againLabel ?? t("aix.solve.again.photo")} onPress={onAgain} style={{ flex: 1 }} /> : null}
        <Button kind="hero" title={action} disabled={!photo} onPress={() => photo && onDone(photo, box)} style={{ flex: 1.7 }} />
      </View>
    </DarkScreen>
  );
}
