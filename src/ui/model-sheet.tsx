/** Choosing a model from what the service offers, or typing its name. */
import type { AiConnection, AiModel, AiProblem } from "@freedomscan/ai";
import { explainError, listModels } from "@freedomscan/ai";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { aiFetch } from "../native/ai.ts";
import { useApp } from "../state/app.tsx";
import { AiProblemCard, CardRow } from "./ai.tsx";
import { ActivityIndicator } from "./ground.tsx";
import { SearchField, Sheet, StatusPill, Txt } from "./kit.tsx";
import { SelectMark } from "./tool.tsx";
import { useTheme } from "./theme.ts";

const SHOWN = 60;

export function ModelRow({ model, selected, first, onPress }: { model: AiModel; selected: boolean; first?: boolean; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const flags = [model.images ? t("aix.con.ok.sees") : "", model.free ? t("aix.con.model.free") : ""].filter(Boolean);
  return (
    <CardRow first={first} onPress={onPress} label={[model.name ?? model.id, ...flags].join(", ")}>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="callout" lines={2}>
          {model.name ?? model.id}
        </Txt>
        {model.name && model.name !== model.id ? (
          <Txt v="label" color={c.textTertiary} lines={1} style={{ fontWeight: "400" }}>
            {model.id}
          </Txt>
        ) : null}
      </View>
      {flags.map((f) => (
        <StatusPill key={f} label={f} tone={f === flags[0] && model.images ? "info" : "success"} />
      ))}
      <SelectMark kind="single" selected={selected} />
    </CardRow>
  );
}

export function ModelSheet({ visible, title, connection, value, automatic, onPick, onClose }: { visible: boolean; title: string; connection: AiConnection; value: string | null; /** Offers "automatic": the model the app would choose. */ automatic?: string | null; onPick: (id: string | null) => void; onClose: () => void }) {
  const { t, locale } = useApp();
  const { c } = useTheme();
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [problem, setProblem] = useState<AiProblem | null>(null);
  const [query, setQuery] = useState("");
  const load = (signal?: AbortSignal) => {
    setProblem(null);
    void listModels(connection, { fetch: aiFetch, signal }).then(setModels, (e: unknown) => signal?.aborted || setProblem(explainError(e, locale)));
  };
  useEffect(() => {
    if (!visible) return;
    const stop = new AbortController();
    setQuery("");
    load(stop.signal);
    return () => stop.abort();
  }, [visible]);
  const q = query.trim().toLowerCase();
  const found = (models ?? []).filter((m) => !q || `${m.id} ${m.name ?? ""}`.toLowerCase().includes(q));
  const pick = (id: string | null) => {
    onPick(id);
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={title} closeLabel={t("common.close")}>
      {(models?.length ?? 0) > 8 || models?.length === 0 ? <SearchField value={query} onChangeText={setQuery} placeholder={t("aix.con.model.search")} label={t("aix.con.model.search")} onSubmit={() => query.trim() && pick(query.trim())} /> : null}
      {models === null && !problem ? (
        <View style={{ minHeight: 160, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={c.primary} />
        </View>
      ) : null}
      {problem ? <AiProblemCard problem={problem} onRetry={() => load()} /> : null}
      {models?.length === 0 ? (
        <Txt v="footnote" color={c.textSecondary}>
          {t("aix.con.model.none")}
        </Txt>
      ) : null}
      <View style={{ marginHorizontal: -20 }}>
        {automatic !== undefined && !q ? (
          <CardRow first onPress={() => pick(null)} label={t("aix.con.default")}>
            <View style={{ flex: 1 }}>
              <Txt v="callout">{t("aix.con.default")}</Txt>
              {automatic ? (
                <Txt v="label" color={c.textTertiary} style={{ fontWeight: "400" }}>
                  {automatic}
                </Txt>
              ) : null}
            </View>
            <SelectMark kind="single" selected={value === null} />
          </CardRow>
        ) : null}
        {found.slice(0, SHOWN).map((m, i) => (
          <ModelRow key={m.id} model={m} first={i === 0 && (automatic === undefined || !!q)} selected={m.id === value} onPress={() => pick(m.id)} />
        ))}
        {q && !found.some((m) => m.id.toLowerCase() === q) && models !== null ? (
          <CardRow first={found.length === 0} onPress={() => pick(query.trim())} label={t("aix.con.model.type", { name: query.trim() })}>
            <Txt v="callout" color={c.primaryText} style={{ flex: 1 }}>
              {t("aix.con.model.type", { name: query.trim() })}
            </Txt>
          </CardRow>
        ) : null}
      </View>
    </Sheet>
  );
}
