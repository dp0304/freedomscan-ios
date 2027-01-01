/** A filing rule as a card: what it is about in colour, the sentence, where the papers go. */
import type { RuleAsks } from "@freedomscan/core";
import { ruleAsks } from "@freedomscan/core";
import type { HueName } from "@freedomscan/ui/tokens";
import type { ReactNode } from "react";
import { View } from "react-native";
import { pathText, ruleText } from "../../lib/rule-words.ts";
import type { KeptRule } from "../../lib/rules.ts";
import type { FolderRecord } from "../../lib/library/types.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile } from "../art.tsx";
import { FolderGlyph } from "../doc-picker.tsx";
import { docTypeHue, docTypeIcon } from "../glyphs.ts";
import { Surface } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Txt } from "../kit.tsx";
import { radius, useTheme } from "../theme.ts";

type Look = { icon: IconName; hue: HueName };

/** What stands for the rule: its kinds of papers, or what it goes by without one. */
function looksOf(asks: RuleAsks): Look[] {
  if (asks.kinds.length > 0) return asks.kinds.map((k) => ({ icon: docTypeIcon(k), hue: docTypeHue(k) }));
  if (asks.senders.length > 0) return [{ icon: "company", hue: "violet" }];
  if (asks.people.length > 0) return [{ icon: "user", hue: "teal" }];
  if (asks.words.length > 0) return [{ icon: "text", hue: "sky" }];
  return [{ icon: "money", hue: "emerald" }];
}

/** One tile, or two of which the second looks out from behind. */
export function RuleTile({ asks, size = 40 }: { asks: RuleAsks; size?: number }) {
  const { c } = useTheme();
  const [first, second] = looksOf(asks);
  if (!first) return null;
  if (!second) return <HueTile icon={first.icon} hue={first.hue} size={size} />;
  const small = Math.round(size * 0.78);
  return (
    <View style={{ width: size, height: size }}>
      <View style={{ position: "absolute", right: 0, top: 0, opacity: 0.9 }}>
        <HueTile icon={second.icon} hue={second.hue} size={small} />
      </View>
      <Surface style={{ position: "absolute", left: -2, bottom: -2, borderRadius: Math.round(small * 0.29) + 2, padding: 2, backgroundColor: c.surface }}>
        <HueTile icon={first.icon} hue={first.hue} size={small} />
      </Surface>
    </View>
  );
}

/** "→ 工作 › 報帳收據  #報帳". Where the folder was deleted it says so; the tags are still given. */
export function RuleTarget({ folder, tags, folders, note, lost }: { folder: string | null; tags: readonly string[]; folders: readonly FolderRecord[]; note?: string; lost?: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  const at = folders.find((f) => f.path === folder);
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 5 }}>
      {lost ? (
        <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexShrink: 1 }}>
          <Icon name="warning" size={17} color={c.warning} />
          <Txt v="footnote" color={c.warning} style={{ flexShrink: 1 }}>
            {t("ru.lost")}
          </Txt>
        </View>
      ) : folder === null ? null : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
          <FolderGlyph folder={at ?? { systemKey: null, name: folder.split("/").pop() ?? folder }} size={20} />
          <Txt v="secondary" weight="500" color={c.textSecondary} lines={2} style={{ flexShrink: 1 }}>
            {pathText(folder)}
          </Txt>
          {note ? (
            <Txt v="footnote" color={c.textTertiary}>
              {note}
            </Txt>
          ) : null}
        </View>
      )}
      {tags.map((x) => (
        <View key={x} style={{ borderRadius: radius.full, backgroundColor: c.bgSecondary, paddingHorizontal: 8, minHeight: 22, justifyContent: "center" }}>
          <Txt v="label" color={c.textSecondary} lines={1} style={{ letterSpacing: 0 }}>
            {`#${x}`}
          </Txt>
        </View>
      ))}
    </View>
  );
}

/** The upper part of every card about a rule: tile, sentence, target; `right` beside the sentence. */
export function RuleBody({ rule, folders, right, dim, note }: { rule: Pick<KeptRule, "rule" | "folder" | "lost">; folders: readonly FolderRecord[]; right?: ReactNode; dim?: boolean; note?: string }) {
  const { i18n } = useApp();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 13 }}>
      <View style={{ alignSelf: "flex-start", paddingTop: 2, opacity: dim ? 0.45 : 1 }}>
        <RuleTile asks={ruleAsks(rule.rule)} />
      </View>
      <View style={{ flex: 1, gap: 5 }}>
        <View style={{ opacity: dim ? 0.5 : 1 }}>
          <Txt v="callout" weight="600" lines={4}>
            {ruleText(i18n, rule.rule)}
          </Txt>
        </View>
        <View style={{ opacity: dim && !rule.lost ? 0.5 : 1 }}>
          <RuleTarget folder={rule.folder} tags={rule.rule.action.addTags ?? []} folders={folders} lost={rule.lost} note={note} />
        </View>
      </View>
      {right}
    </View>
  );
}
