/** Changes one value of a data card, each in the way it is easiest to give: a day in a calendar, a sex as a choice. */
import type { CardKey } from "@freedomscan/core";
import { useEffect, useState } from "react";
import type { KeyboardTypeOptions } from "react-native";
import { DATE_KEYS, wrongValue } from "@freedomscan/core/cards";
import { useApp } from "../../state/app.tsx";
import { ChoiceSheet, DateSheet } from "../edit-sheets.tsx";
import { Button, Sheet, TextField } from "../kit.tsx";
import { cardKeyName } from "./card-words.ts";

const KEYBOARD: Partial<Record<CardKey, KeyboardTypeOptions>> = { phone: "phone-pad", homePhone: "phone-pad", email: "email-address" };

/** `onSave("")`: the value goes. */
export function ValueSheet({ edit, onSave, onClose }: { edit: { key: CardKey; value: string } | null; onSave: (key: CardKey, value: string) => void; onClose: () => void }) {
  const { t } = useApp();
  // The sheet keeps its content while it slides away.
  const [shown, setShown] = useState(edit);
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => {
    if (!edit) return;
    setShown(edit);
    setText(edit.value);
    setWrong(null);
  }, [edit]);
  const now = edit ?? shown;
  if (!now) return null;
  const title = t(cardKeyName(now.key));
  const visible = edit !== null;
  if (DATE_KEYS.has(now.key)) return <DateSheet visible={visible} title={title} value={now.value || null} onSave={(iso) => onSave(now.key, iso ?? "")} onClose={onClose} />;
  if (now.key === "sex")
    return (
      <ChoiceSheet
        visible={visible}
        title={title}
        options={(["F", "M"] as const).map((v) => ({ value: v, label: t(`dc.sex.${v}`) }))}
        value={now.value as "F" | "M"}
        onPick={(v) => {
          onClose();
          onSave("sex", v);
        }}
        onClose={onClose}
      />
    );
  const save = () => {
    if (wrongValue(now.key, text)) {
      setWrong(t("dc.wrong.email"));
      return;
    }
    onClose();
    if (text.trim() !== now.value.trim()) onSave(now.key, text.trim());
  };
  const long = now.key === "address";
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")} footer={<Button title={t("common.save")} onPress={save} />}>
      <TextField
        key={now.key}
        value={text}
        onChangeText={(v) => {
          setText(v);
          setWrong(null);
        }}
        autoFocus
        error={wrong}
        accessibilityLabel={title}
        keyboardType={KEYBOARD[now.key]}
        autoCapitalize={now.key === "email" ? "none" : undefined}
        autoCorrect={false}
        multiline={long}
        returnKeyType={long ? undefined : "done"}
        onSubmitEditing={long ? undefined : save}
      />
    </Sheet>
  );
}
