/** What an AI asks for that is connected to the user's own server (§8.18): what waits for an answer, and what was decided. */
import { useEffect, useState } from "react";
import { requests, useRequests } from "../src/native/requests.ts";
import { useApp } from "../src/state/app.tsx";
import { Panel, Scene } from "../src/ui/art.tsx";
import { ActivityIndicator } from "../src/ui/ground.tsx";
import { IconButton, Txt } from "../src/ui/kit.tsx";
import { BarScreen } from "../src/ui/nav-bar.tsx";
import { openDocument, RequestCard, useRequestPapers } from "../src/ui/server/request-card.tsx";
import { ServerTrouble } from "../src/ui/server/server-trouble.tsx";
import { useUnlocked } from "../src/ui/server/use-unlocked.ts";
import { SettingRow, SettingsPanel } from "../src/ui/setting-row.tsx";
import { useTheme } from "../src/ui/theme.ts";

export default function Requests() {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const { list, error } = useRequests();
  const { paperOf, locked } = useRequestPapers();
  const { opened, unlock } = useUnlocked();
  const [looking, setLooking] = useState(false);
  const look = async () => {
    setLooking(true);
    await requests.look();
    setLooking(false);
  };
  useEffect(() => {
    void look();
    return () => requests.forget();
  }, []);
  const waiting = (list ?? []).filter((r) => r.status === "pending");
  const decided = (list ?? []).filter((r) => r.status !== "pending").slice(0, 30);

  return (
    <BarScreen bar={{ title: t("rq.title"), actions: <IconButton icon="sync" label={t("m.sync.now")} onPress={() => void look()} disabled={looking} /> }}>
      <Txt v="secondary" color={c.textSecondary} room={16}>
        {t("rq.intro")}
      </Txt>
      <ServerTrouble error={error} />
      {list === null && !error ? <ActivityIndicator color={c.primary} style={{ marginTop: 32 }} /> : null}
      {list !== null && waiting.length === 0 ? (
        <Panel style={{ alignItems: "center", paddingTop: 22, paddingBottom: 24, paddingHorizontal: 22, gap: 6 }}>
          <Scene name="ai" width={188} />
          <Txt v="headline" center style={{ marginTop: 10 }}>
            {t("rq.empty")}
          </Txt>
          <Txt v="secondary" center color={c.textSecondary}>
            {t("rq.empty.body")}
          </Txt>
        </Panel>
      ) : null}
      {waiting.map((r) => (
        <RequestCard key={r.id} request={r} opened={opened} onUnlock={() => void unlock()} />
      ))}
      {decided.length > 0 ? (
        <SettingsPanel title={t("rq.earlier")}>
          {decided.map((r) => {
            const closed = locked(r) && !opened;
            const paper = paperOf(r.status === "approved" ? (r.resultId ?? r.documentId) : r.documentId);
            return (
              <SettingRow
                key={r.id}
                icon={closed ? "lock" : r.status === "approved" ? "check" : "close"}
                hue={r.status === "approved" && !closed ? "emerald" : "ink"}
                label={closed ? t("nw.locked") : r.summary}
                desc={`${t(`rq.status.${r.status}`)} · ${i18n.moment(r.at)}`}
                chevron={!closed && paper !== null}
                onPress={closed ? () => void unlock() : paper ? () => openDocument(paper) : undefined}
              />
            );
          })}
        </SettingsPanel>
      ) : null}
    </BarScreen>
  );
}
