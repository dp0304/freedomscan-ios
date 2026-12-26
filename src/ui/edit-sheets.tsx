/** Small sheets that change one thing: a line of text, a date, a document type, tags. */
import { DocumentType } from "@freedomscan/schema";
import { useEffect, useState } from "react";
import { View, type KeyboardTypeOptions } from "react-native";
import { useApp } from "../state/app.tsx";
import { Calendar } from "./calendar.tsx";
import { Button, Chip, OptionList, Sheet, TextField, TextLink } from "./kit.tsx";
import { TypeGrid } from "./tile-grid.tsx";

export function TextSheet({
  visible,
  title,
  initial,
  onSave,
  onClose,
  placeholder,
  helper,
  keyboardType,
  allowEmpty,
  saveLabel,
  multiline,
  check,
}: {
  visible: boolean;
  title: string;
  initial: string;
  onSave: (value: string) => void;
  onClose: () => void;
  placeholder?: string;
  helper?: string;
  keyboardType?: KeyboardTypeOptions;
  allowEmpty?: boolean;
  saveLabel?: string;
  multiline?: boolean;
  /** What is wrong with the text; null: nothing. */
  check?: (text: string) => string | null;
}) {
  const { t } = useApp();
  const [text, setText] = useState(initial);
  useEffect(() => {
    if (visible) setText(initial);
  }, [visible, initial]);
  const wrong = text.trim() === "" ? null : (check?.(text.trim()) ?? null);
  const ok = !wrong && (allowEmpty || text.trim() !== "");
  const save = () => {
    if (!ok) return;
    onClose();
    if (text.trim() !== initial.trim()) onSave(text.trim());
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")} footer={<Button title={saveLabel ?? t("common.save")} disabled={!ok} onPress={save} />}>
      <TextField value={text} onChangeText={setText} autoFocus placeholder={placeholder} helper={helper} error={wrong} keyboardType={keyboardType} accessibilityLabel={title} multiline={multiline} returnKeyType={multiline ? undefined : "done"} onSubmitEditing={multiline ? undefined : save} />
    </Sheet>
  );
}

export function DateSheet({ visible, title, value, onSave, onClose }: { visible: boolean; title: string; value: string | null; onSave: (iso: string | null) => void; onClose: () => void }) {
  const { t } = useApp();
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")}>
      <Calendar
        key={`${visible}-${value}`}
        value={value}
        onChange={(d) => {
          onClose();
          onSave(d);
        }}
      />
      {value ? (
        <View style={{ alignItems: "center" }}>
          <TextLink
            label={t("di.clearDate")}
            onPress={() => {
              onClose();
              onSave(null);
            }}
          />
        </View>
      ) : null}
    </Sheet>
  );
}

export function TypeSheet({ visible, title, value, types = DocumentType.options, onSave, onClose }: { visible: boolean; title: string; value: DocumentType | null; types?: readonly DocumentType[]; onSave: (type: DocumentType) => void; onClose: () => void }) {
  const { t } = useApp();
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")}>
      <View style={{ marginHorizontal: -8 }}>
        <TypeGrid
          types={types}
          value={value}
          onPick={(ty) => {
            onClose();
            if (ty !== value) onSave(ty);
          }}
        />
      </View>
    </Sheet>
  );
}

export function TagSheet({ visible, tags, onChange, onClose }: { visible: boolean; tags: readonly string[]; onChange: (tags: string[]) => void; onClose: () => void }) {
  const { t, library } = useApp();
  const [text, setText] = useState("");
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    if (!visible) return;
    setText("");
    void library?.repo.listTags().then((x) => setKnown(x.map((y) => y.name)));
  }, [visible, library]);
  const add = () => {
    const tag = text.trim().replace(/^#/, "");
    setText("");
    if (tag && !tags.includes(tag)) onChange([...tags, tag]);
  };
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t("ds.tags")}
      closeLabel={t("common.close")}
      footer={
        <Button
          title={t("common.done")}
          onPress={() => {
            add();
            onClose();
          }}
        />
      }
    >
      <TextField value={text} onChangeText={setText} placeholder={t("ds.tags.new")} accessibilityLabel={t("ds.tags.new")} returnKeyType="done" onSubmitEditing={add} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingVertical: 2 }}>
        {[...new Set([...tags, ...known])].map((x) => (
          <Chip key={x} label={x} selected={tags.includes(x)} onPress={() => onChange(tags.includes(x) ? tags.filter((y) => y !== x) : [...tags, x])} />
        ))}
      </View>
    </Sheet>
  );
}

/** A short list to choose one thing from. */
export function ChoiceSheet<T extends string>({ visible, title, options, value, onPick, onClose }: { visible: boolean; title: string; options: readonly { value: T; label: string; desc?: string }[]; value?: T | null; onPick: (v: T) => void; onClose: () => void }) {
  const { t } = useApp();
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")}>
      <OptionList
        options={[...options]}
        value={value ?? null}
        onChange={(v) => {
          onClose();
          onPick(v);
        }}
      />
    </Sheet>
  );
}
