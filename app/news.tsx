/**
 * What the user's own server has to tell: first what an AI asks for and waits for, then the news. What was in sight for
 * a moment has been read; its mark stays until the page is left.
 */
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { reachable } from "../src/lib/network.ts";
import type { NewsLine } from "../src/lib/server/news.ts";
import { isServerKind } from "../src/lib/sync/targets.ts";
import { news, useNews } from "../src/native/news.ts";
import { requests, useRequests } from "../src/native/requests.ts";
import { useApp } from "../src/state/app.tsx";
import { Panel, SectionTitle } from "../src/ui/art.tsx";
import { ActivityIndicator } from "../src/ui/ground.tsx";
import { EmptyState, IconButton, TextLink, Txt } from "../src/ui/kit.tsx";
import { BarScreen } from "../src/ui/nav-bar.tsx";
import { NewsRow, openNews } from "../src/ui/server/news-row.tsx";
import { RequestCard } from "../src/ui/server/request-card.tsx";
import { ServerTrouble } from "../src/ui/server/server-trouble.tsx";
import { useGlance } from "../src/ui/server/use-glance.ts";
import { useUnlocked } from "../src/ui/server/use-unlocked.ts";
import { useTheme } from "../src/ui/theme.ts";

/** With more new ones than these nobody has to scroll through all of them. */
const MANY = 8;
/** So many of those that are known already; the rest when somebody asks. */
const SOME = 20;

export default function News() {
  const { t, settings } = useApp();
  const { c } = useTheme();
  const { lines, error } = useNews();
  const asked = useRequests();
  const { opened, unlock } = useUnlocked();
  const [looking, setLooking] = useState(false);
  const [older, setOlder] = useState(false);
  /** New when the page was opened, or since. */
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const look = async () => {
    setLooking(true);
    await Promise.all([news.look(), requests.look()]);
    setLooking(false);
  };
  useEffect(() => {
    void look();
    return () => requests.forget();
  }, []);
  useEffect(() => {
    const now = (lines ?? []).filter((l) => l.fresh).map((l) => l.id);
    if (now.length > 0) setMarked((m) => (now.every((id) => m.has(id)) ? m : new Set([...m, ...now])));
  }, [lines]);
  const all = lines ?? [];
  // (Nobody has read what still lies behind the lock.)
  const glance = useGlance(all.flatMap((l) => (l.fresh && (opened || !l.locked) ? [l.id] : [])), (ids) => news.saw(ids));

  const connected = isServerKind(reachable(settings)?.kind);
  const trouble = error ?? asked.error;
  const waiting = (asked.list ?? []).filter((r) => r.status === "pending");
  const fresh = all.filter((l) => l.fresh || marked.has(l.id));
  const known = all.filter((l) => !fresh.includes(l));
  const some = older ? known : known.slice(0, SOME);

  const press = async (line: NewsLine) => {
    if (line.locked && !opened && !(await unlock())) return;
    openNews(line);
  };
  const rows = (list: readonly NewsLine[], mark: boolean) => (
    <Panel style={{ overflow: "hidden", paddingVertical: 2 }}>
      {list.map((line, i) => (
        <View key={line.id}>
          {i > 0 ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 65 }} /> : null}
          <NewsRow ref={mark ? glance(line.id) : undefined} line={opened ? { ...line, locked: false } : line} fresh={mark} onPress={() => void press(line)} />
        </View>
      ))}
    </Panel>
  );
  return (
    <BarScreen bar={{ title: t("nw.title"), actions: connected ? <IconButton icon="sync" label={t("m.sync.now")} onPress={() => void look()} disabled={looking} /> : null }}>
      {connected ? <ServerTrouble error={trouble} /> : null}
      {connected && lines === null && !trouble ? <ActivityIndicator color={c.primary} style={{ marginTop: 32 }} /> : null}
      {waiting.length > 0 ? (
        <View style={{ gap: 12 }}>
          <View>
            <SectionTitle title={t("nw.asks")} />
            <Txt v="footnote" color={c.textSecondary} style={{ marginTop: -6, paddingHorizontal: 2 }}>
              {t("rq.intro")}
            </Txt>
          </View>
          {waiting.map((r) => (
            <RequestCard key={r.id} request={r} opened={opened} onUnlock={() => void unlock()} />
          ))}
        </View>
      ) : null}
      {fresh.length > 0 ? (
        <View>
          <SectionTitle
            title={t("nw.new")}
            link={fresh.length > MANY ? t("nw.readAll") : undefined}
            onLink={() => {
              news.saw(fresh.map((l) => l.id));
              setMarked(new Set());
            }}
          />
          {rows(fresh, true)}
        </View>
      ) : null}
      {known.length > 0 ? (
        <View>
          {fresh.length > 0 || waiting.length > 0 ? <SectionTitle title={t("nw.earlier")} /> : null}
          {rows(some, false)}
          {some.length < known.length ? (
            <View style={{ alignItems: "center", marginTop: 14 }}>
              <TextLink label={t("nw.older")} onPress={() => setOlder(true)} />
            </View>
          ) : null}
        </View>
      ) : null}
      {!connected || (lines?.length === 0 && waiting.length === 0) ? <EmptyState icon="bell" title={t("nw.empty")} body={t("nw.empty.body")} /> : null}
    </BarScreen>
  );
}
