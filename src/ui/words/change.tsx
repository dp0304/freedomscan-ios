/** "Old words → new words" in one line, with only the letters that differ in colour. */
import { diffText } from "@freedomscan/core";
import { useMemo } from "react";
import { useApp } from "../../state/app.tsx";
import { Text } from "../ground.tsx";
import { Txt } from "../kit.tsx";
import { useTheme, type TextVariant } from "../theme.ts";
import { useMarks } from "./marks.ts";

export function ChangeText({ before, after, v = "headline", lines = 4 }: { before: string; after: string | null; v?: TextVariant; lines?: number }) {
  const { t } = useApp();
  const { c } = useTheme();
  const old = before.trim(), next = after?.trim() ?? null;
  const parts = useMemo(() => (next && old && old.length + next.length < 160 ? diffText(old, next) : null), [old, next]);
  const label = next === null ? old : old === "" ? t("aix.wd.add", { text: next }) : next === "" ? t("aix.wd.remove", { text: old }) : `${old} → ${next}`;
  // Almost nothing in common: colouring single letters would only be noise.
  const alike = parts !== null && parts.filter((p) => p.op === "same").reduce((n, p) => n + p.text.length, 0) >= 0.34 * Math.max(old.length, next!.length);
  const { gone, fresh } = useMarks();
  return (
    <Txt v={v} lines={lines} style={{ flexShrink: 1, fontWeight: "500" }} selectable>
      {next === null ? (
        <Text style={{ color: c.danger }}>{old}</Text>
      ) : old === "" || next === "" ? (
        <Text style={old === "" ? fresh : gone}>{label}</Text>
      ) : (
        <>
          {alike ? parts!.filter((p) => p.op !== "ins").map((p, i) => (p.op === "del" ? <Text key={i} style={gone}>{p.text}</Text> : p.text)) : <Text style={gone}>{old}</Text>}
          <Text style={{ color: c.textTertiary, fontWeight: "400" }}>{"  →  "}</Text>
          {alike ? parts!.filter((p) => p.op !== "del").map((p, i) => (p.op === "ins" ? <Text key={i} style={fresh}>{p.text}</Text> : p.text)) : <Text style={fresh}>{next}</Text>}
        </>
      )}
    </Txt>
  );
}
