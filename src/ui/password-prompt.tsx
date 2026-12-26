/** Asks for the password of a locked PDF while it is being imported. */
import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { useApp } from "../state/app.tsx";
import { Button, Sheet, TextField, Txt } from "./kit.tsx";
import { useTheme } from "./theme.ts";

type Prompt = (file: { name: string }, retry: boolean) => Promise<string | null>;

/** `const [prompt, sheet] = usePasswordPrompt()`: give `prompt` to `docs.importFiles`, draw `sheet`. Null: they gave up. */
export function usePasswordPrompt(): [Prompt, ReactNode] {
  const { t, locked } = useApp();
  const { c } = useTheme();
  const [now, setNow] = useState<{ name: string; retry: boolean; answer: (v: string | null) => void } | null>(null);
  const [text, setText] = useState("");
  const prompt: Prompt = (file, retry) =>
    new Promise((answer) => {
      setText("");
      setNow({ name: file.name, retry, answer });
    });
  const reply = (v: string | null) => {
    now?.answer(v);
    setNow(null);
  };
  return [
    prompt,
    <Sheet
      key="password"
      // (It would open above the lock, with the name of the file.)
      visible={now !== null && !locked}
      onClose={() => reply(null)}
      title={t("im.password")}
      closeLabel={t("common.close")}
      footer={
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button kind="secondary" style={{ flex: 1 }} title={t("common.cancel")} onPress={() => reply(null)} />
          <Button style={{ flex: 1 }} title={t("im.password.open")} disabled={!text} onPress={() => reply(text)} />
        </View>
      }
    >
      <Txt v="callout" color={c.textSecondary} style={{ marginBottom: 14 }}>
        {t("im.password.body", { name: now?.name ?? "" })}
      </Txt>
      <TextField value={text} onChangeText={setText} secure revealLabel={t("m.sync.reveal")} autoFocus autoCapitalize="none" autoCorrect={false} error={now?.retry ? t("im.password.wrong") : null} accessibilityLabel={t("im.password")} onSubmitEditing={() => text && reply(text)} />
    </Sheet>,
  ];
}
