/** The sheets of the rule editor: names and words with what is in the library to choose from, an amount, kinds of papers, the folder. */
import { nameMeant, typedNumber } from "@freedomscan/core";
import { DocumentType } from "@freedomscan/schema";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useApp } from "../../state/app.tsx";
import { FolderPicker } from "../doc-picker.tsx";
import { Button, Chip, Sheet, TextField, TextLink, Txt } from "../kit.tsx";
import { useTheme } from "../theme.ts";
import { TypeGrid } from "../tile-grid.tsx";

export interface Known {
  name: string;
  /** On how many papers it stands. */
  count?: number;
  /** How they spell it besides. */
  also?: readonly string[];
}

/** "Other" is what the app could not tell the kind of: nothing to go by. */
const KINDS = DocumentType.options.filter((k) => k !== "other");

export function KindsSheet({ visible, value, counts, onChange, onClose }: { visible: boolean; value: readonly DocumentType[]; counts: ReadonlyMap<DocumentType, number>; onChange: (kinds: DocumentType[]) => void; onClose: () => void }) {
  const { t } = useApp();
  return (
    <Sheet visible={visible} onClose={onClose} title={t("ru.kind")} closeLabel={t("common.close")} footer={<Button title={t("common.done")} onPress={onClose} />}>
      <View style={{ marginHorizontal: -8 }}>
        {/* What there is most of comes first. */}
        <TypeGrid types={[...KINDS].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))} counts={counts} value={value} onPick={(k) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])} />
      </View>
    </Sheet>
  );
}

const plain = (s: string): string => s.normalize("NFKC").toLowerCase();
/** (The sign between several names in a condition.) */
const clean = (s: string): string => s.replace(/\|/g, " ").replace(/\s+/g, " ").trim();

export function NamesSheet({ visible, title, placeholder, helper, known, knownTitle, value, onChange, onClose }: { visible: boolean; title: string; placeholder: string; helper?: string; known: readonly Known[]; knownTitle?: string; value: readonly string[]; onChange: (names: string[]) => void; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [text, setText] = useState("");
  useEffect(() => {
    if (visible) setText("");
  }, [visible]);
  const add = (name: string) => {
    setText("");
    if (name && !value.some((x) => plain(x) === plain(name))) onChange([...value, name]);
  };
  // Somebody who types "cos" means 好市多, too; then the chip says what the papers call it.
  const left = known
    .flatMap((k) => {
      const as = value.some((x) => plain(x) === plain(k.name)) ? null : nameMeant(clean(text), k.name, k.also);
      return as === null ? [] : [{ ...k, label: [as === k.name ? k.name : `${k.name} · ${as}`, k.count].filter(Boolean).join("  ") }];
    })
    .slice(0, 24);
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={title}
      closeLabel={t("common.close")}
      footer={
        <Button
          title={t("common.done")}
          onPress={() => {
            add(clean(text));
            onClose();
          }}
        />
      }
    >
      <TextField value={text} onChangeText={setText} placeholder={placeholder} helper={helper} accessibilityLabel={placeholder} returnKeyType="done" autoCorrect={false} autoFocus={known.length === 0 && value.length === 0} onSubmitEditing={() => add(clean(text))} />
      {value.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 2 }}>
          {value.map((x) => (
            <Chip key={x} label={x} selected onPress={() => onChange(value.filter((y) => y !== x))} />
          ))}
        </View>
      ) : null}
      {left.length > 0 ? (
        <View style={{ gap: 9, paddingTop: 4 }}>
          {knownTitle ? (
            <Txt v="footnote" weight="600" color={c.textTertiary}>
              {knownTitle}
            </Txt>
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {left.map((k) => (
              <Chip key={k.name} label={k.label} onPress={() => add(k.name)} />
            ))}
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

export function AmountSheet({ visible, from, to, onSave, onClose }: { visible: boolean; from: number | null; to: number | null; onSave: (from: number | null, to: number | null) => void; onClose: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const [low, setLow] = useState("");
  const [high, setHigh] = useState("");
  useEffect(() => {
    if (!visible) return;
    setLow(from === null ? "" : String(from));
    setHigh(to === null ? "" : String(to));
  }, [visible]);
  /** Null: nothing is asked; undefined: that is no amount. */
  const read = (s: string): number | null | undefined => {
    if (s.trim() === "") return null;
    const n = typedNumber(s, i18n.locale);
    return n === null || n < 0 ? undefined : n;
  };
  const [a, b] = [read(low), read(high)];
  const digits = (n: number | null | undefined) => (n === undefined ? t("ru.amount.digits") : null);
  const wrong = typeof a === "number" && typeof b === "number" && a > b ? t("ru.amount.wrong") : null;
  const save = () => {
    if (a === undefined || b === undefined || wrong) return;
    onSave(a, b);
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("ru.amount")} closeLabel={t("common.close")} footer={<Button title={t("common.done")} disabled={a === undefined || b === undefined || wrong !== null} onPress={save} />}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <TextField label={t("ru.amount.from")} value={low} onChangeText={setLow} placeholder={t("ru.any")} keyboardType="decimal-pad" autoFocus error={digits(a)} />
        </View>
        <View style={{ flex: 1 }}>
          <TextField label={t("ru.amount.to")} value={high} onChangeText={setHigh} placeholder={t("ru.any")} keyboardType="decimal-pad" error={digits(b) ?? wrong} onSubmitEditing={save} />
        </View>
      </View>
      <Txt v="footnote" color={c.textTertiary}>
        {t("ru.amount.d")}
      </Txt>
    </Sheet>
  );
}

export function FolderSheet({ visible, value, onChange, onClose }: { visible: boolean; value: string | null; onChange: (path: string | null) => void; onClose: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const pick = (path: string | null) => {
    onChange(path);
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={t("ru.folder")} closeLabel={t("common.close")} background={c.bg}>
      <View style={{ gap: 12, paddingBottom: 8 }}>
        {value ? (
          <View style={{ alignItems: "center" }}>
            <TextLink label={t("ru.folder.reset")} onPress={() => pick(null)} />
          </View>
        ) : null}
        <FolderPicker value={value} onChange={(f) => pick(f.path)} />
      </View>
    </Sheet>
  );
}
