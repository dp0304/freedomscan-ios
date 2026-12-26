/** The news of the user's own server as lines: a picture of what it is about, the server's words, when it was. */
import type { HueName } from "@freedomscan/ui/tokens";
import { router, useIsFocused } from "expo-router";
import { useEffect, type Ref } from "react";
import { Linking, View, type ViewInstance } from "react-native";
import type { NewsLine } from "../../lib/server/news.ts";
import { news, useNews } from "../../native/news.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile } from "../art.tsx";
import { cameIn, useThumbUri } from "../doc-row.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { IconTile, Txt } from "../kit.tsx";
import { PaperThumb } from "../paper.tsx";
import { Press } from "../press.tsx";
import { isCjkText, useTheme } from "../theme.ts";

/** `alarm`: something is wrong, or somebody should act. */
const FACE: Record<string, { icon: IconName; hue: HueName } | { icon: IconName; alarm: "warning" | "danger" }> = {
  reminder_due: { icon: "clock", hue: "amber" },
  mistake_review: { icon: "mistakeBook", hue: "amber" },
  inbox_submission: { icon: "inbox", hue: "emerald" },
  inbox_missing_items: { icon: "inbox", hue: "amber" },
  ai_connected: { icon: "sparkle", hue: "violet" },
  ai_quota_almost_used: { icon: "sparkle", hue: "violet" },
  ai_anomaly: { icon: "warning", alarm: "danger" },
  family_new_document: { icon: "family", hue: "sky" },
  emergency_access_requested: { icon: "key", alarm: "danger" },
  emergency_access_granted: { icon: "key", hue: "sky" },
  auto_renew_notice: { icon: "star", hue: "amber" },
  storage_almost_full: { icon: "cloud", alarm: "warning" },
  mail_failed: { icon: "mail", alarm: "warning" },
};
/** A server that is newer than the app has more to tell. */
const OTHER = { icon: "bell", hue: "cobalt" } as const;

/** A paper shows itself instead of a sign. */
export function NewsArt({ line, size }: { line: Pick<NewsLine, "kind" | "paper" | "locked">; size: number }) {
  const thumb = useThumbUri();
  if (line.locked) return <HueTile icon="lock" hue="ink" size={size} />;
  if (line.paper)
    return (
      <View style={{ width: size, alignItems: "center" }}>
        <PaperThumb uri={thumb(line.paper)} width={size - 2} maxHeight={Math.round(size * 1.25)} seed={line.paper.id} />
      </View>
    );
  const face = FACE[line.kind] ?? OTHER;
  return "alarm" in face ? <IconTile icon={face.icon} tone={face.alarm} size={size} /> : <HueTile icon={face.icon} hue={face.hue} size={size} />;
}

/** The words of a line, without those that nobody but the owner may read. */
export function useNewsWords(): (line: Pick<NewsLine, "title" | "body" | "locked">) => { title: string; body: string } {
  const { t } = useApp();
  return ({ title, body, locked }) => (locked ? { title: t("nw.locked"), body: t("nw.locked.body") } : { title, body });
}

/** Goes where a line leads. */
export function openNews(line: Pick<NewsLine, "id" | "go">): void {
  news.saw([line.id]);
  const { go } = line;
  if (go?.to === "document") router.push({ pathname: "/document/[id]", params: { id: go.id } });
  else if (go?.to === "folder") router.push({ pathname: "/folder", params: { path: go.path } });
  else if (go) void Linking.openURL(go.url).catch(() => undefined);
}

/** `fresh`: marked as new, also after it was seen, as long as the page stays open. */
export function NewsRow({ line, fresh, onPress, ref }: { line: NewsLine; fresh: boolean; onPress: () => void; ref?: Ref<ViewInstance> }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const { title, body } = useNewsWords()(line);
  const when = cameIn(i18n, line.at);
  const web = line.go?.to === "web" && !line.locked;
  return (
    <View ref={ref} collapsable={false}>
      <Press
        accessibilityRole={line.go || line.locked ? "button" : undefined}
        accessibilityLabel={[fresh ? t("nw.new") : "", title, body, when].filter(Boolean).join(", ")}
        accessibilityHint={web ? t("nw.web") : undefined}
        disabled={!line.go && !line.locked}
        onPress={onPress}
        feedback="highlight"
        style={{ flexDirection: "row", gap: 13, paddingHorizontal: 16, paddingVertical: 13 }}
      >
        <NewsArt line={line} size={36} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Txt v="callout" weight={fresh ? "600" : "500"} lines={3} style={{ flex: 1 }}>
              {title}
            </Txt>
            {fresh ? <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: isCjkText() ? 9 : 7, backgroundColor: c.primary }} /> : null}
          </View>
          {body ? (
            <Txt v="footnote" color={c.textSecondary} lines={5}>
              {body}
            </Txt>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 1 }}>
            <Txt v="label" color={c.textTertiary} tabular style={{ fontWeight: "400" }}>
              {when}
            </Txt>
            {web ? <Icon name="externalLink" size={13} color={c.textTertiary} /> : null}
          </View>
        </View>
      </Press>
    </View>
  );
}

/** Whoever is in a folder sees what came into it: that is no news any more. */
export function useSeenIn(path: string): void {
  const { lines } = useNews();
  const { locked } = useApp();
  const there = useIsFocused() && !locked;
  useEffect(() => {
    if (there) news.saw((lines ?? []).filter((l) => l.fresh && l.go?.to === "folder" && l.go.path === path).map((l) => l.id));
  }, [lines, path, there]);
}
