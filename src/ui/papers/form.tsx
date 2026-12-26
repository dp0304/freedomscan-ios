/** Filling in, over the whole screen: one section of a résumé after the other, or all of a letter. */
import { useEffect, useRef, useState } from "react";
import { ScrollView, View, type ScrollViewInstance } from "react-native";
import { sampleContent, templateInfo } from "@freedomscan/studio/compose/registry";
import { groupsOf, withDays, type Spot, type Values } from "../../lib/papers/form.ts";
import { pageLang, type PageLang } from "../../lib/pictures/lang.ts";
import { useApp } from "../../state/app.tsx";
import { useColumn } from "../column.tsx";
import { BottomBar, Button, useKeyboardHeight } from "../kit.tsx";
import { NavBar } from "../nav-bar.tsx";
import { pageInset, useTheme } from "../theme.ts";
import { PaperField } from "./fields.tsx";

export function PaperForm({ template, values, onChange, lang, at, focus, onAt, onClose }: { template: string; values: Values; onChange: (v: Values) => void; lang: PageLang; /** Section in view. */ at: number; /** The field that was tapped on the page. */ focus: Spot | null; onAt: (i: number) => void; onClose: () => void }) {
  const { t, locale } = useApp();
  const { c } = useTheme();
  const { side } = useColumn();
  const keyboard = useKeyboardHeight();
  const app = pageLang(locale);
  const groups = groupsOf(template);
  const group = groups[at] ?? groups[0];
  const next = groups[at + 1];
  const [sample] = useState(() => sampleContent<Values>(template, lang));
  const scroll = useRef<ScrollViewInstance>(null);
  const places = useRef<Record<string, number>>({});
  const nameOf = (i: number) => (groups[i]?.id === "person" ? t("aix.cv.person") : groups.length > 1 ? (groups[i]?.slots[0]?.label[app] ?? "") : templateInfo(template).name[app]);

  // The tapped field, a little below the top.
  useEffect(() => {
    if (!focus) return;
    const id = setTimeout(() => {
      const y = places.current[focus.slot];
      if (y) scroll.current?.scrollTo({ y: Math.max(0, y - 16), animated: false });
    }, 80);
    return () => clearTimeout(id);
  }, [focus]);
  // Another section starts at its top.
  useEffect(() => {
    if (!focus) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [at]);

  if (!group) return null;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingBottom: keyboard }}>
      <NavBar title={nameOf(at)} onBack={onClose} />
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 12, paddingBottom: 28, gap: 18 }} keyboardShouldPersistTaps="handled">
        {group.slots.map((s) => (
          <View key={s.key} onLayout={(e) => (places.current[s.key] = e.nativeEvent.layout.y)}>
            <PaperField
              template={template}
              slot={s}
              value={values[s.key]}
              onChange={(v) => onChange(withDays(values, { ...values, [s.key]: v }))}
              lang={{ app, page: lang }}
              sample={sample[s.key]}
              focus={focus}
            />
          </View>
        ))}
      </ScrollView>
      {keyboard > 0 ? null : (
        <BottomBar>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind={next ? "secondary" : "primary"} title={t("aix.cv.see")} onPress={onClose} style={{ flex: next ? 2 : 1 }} />
            {next ? <Button kind="primary" title={t("aix.cv.next", { name: nameOf(at + 1) })} onPress={() => onAt(at + 1)} style={{ flex: 3 }} /> : null}
          </View>
        </BottomBar>
      )}
    </View>
  );
}
