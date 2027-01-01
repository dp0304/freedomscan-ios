/**
 * "Send to computer": the phone shows a page in the local network, the computer opens it in its
 * browser. The picture on top is what the person sees over there, with the real address and number.
 */
import { startActivityAsync } from "expo-intent-launcher";
import { router } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { useWindowDimensions } from "react-native";
import type { ListedDocument } from "../lib/library/types.ts";
import { isMoving } from "../lib/transfer.ts";
import { mimeOf, openWith, saveToFolder } from "../native/deliver.ts";
import { canServe } from "../native/fs-share.ts";
import { openSystemSettings } from "../native/platform.ts";
import { useApp } from "../state/app.tsx";
import { useTransfer, type Received, type Transfer } from "../state/transfer.ts";
import { Panel, SectionTitle } from "./art.tsx";
import { ask } from "./ask.tsx";
import { BasicModeNote, useBasicMode } from "./basic-mode.tsx";
import { useThumbUri } from "./doc-row.tsx";
import { DocsSheet } from "./docs-sheet.tsx";
import { toastError } from "./errors.ts";
import { Surface, View } from "./ground.tsx";
import { Icon } from "./icons.tsx";
import { Banner, Button, EmptyState, IconButton, Txt } from "./kit.tsx";
import { goBack } from "./nav-bar.tsx";
import { BrandTile, PaperThumb } from "./paper.tsx";
import { usePasswordPrompt } from "./password-prompt.tsx";
import { Press } from "./press.tsx";
import { ProgressBar } from "./progress.tsx";
import { QrCode } from "./qr.tsx";
import { maySend } from "./sensitive.ts";
import { alpha, isIOS, pageInset, radius, useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";
import { ToolScreen } from "./tool.tsx";
import { useBack } from "./use-back.ts";

export function SendScreen({ ids }: { ids: readonly string[] }) {
  const { t, library } = useApp();
  const { c } = useTheme();
  const [adding, setAdding] = useState(false);
  const [prompt, promptSheet] = usePasswordPrompt();
  const x = useTransfer(prompt);
  const { docs, chosen } = x;
  const basic = useBasicMode();

  const add = async (found: readonly ListedDocument[]) => {
    x.touch();
    // What the computer can open already needs no second question.
    const more = found.filter((d) => !chosen.includes(d.id));
    if (more.length > 0 && (await maySend(t, more, "computer"))) x.choose((now) => [...now, ...more.map((d) => d.id).filter((id) => !now.includes(id))]);
  };
  // What the screen was opened for goes through the same question.
  useEffect(() => {
    if (!library || ids.length === 0) return;
    void Promise.all(ids.map((id) => library.repo.getDocument(id))).then((found) => add(found.filter((d) => d !== null)));
  }, [library]);

  const leave = x.last && isMoving(x)
    ? () =>
        ask(t("cv.send.leave"), t("cv.send.leave.d"), [
          { text: t("cv.send.stay"), style: "cancel" },
          { text: t("cv.send.stop"), style: "destructive", onPress: goBack },
        ])
    : null;
  useBack(leave);

  if (!canServe)
    return (
      <ToolScreen title={t("cv.send")}>
        <EmptyState icon="computer" title={t("cv.send.failed")} />
      </ToolScreen>
    );
  return (
    <ToolScreen title={t("cv.send")} onBack={leave ?? goBack} gap={26}>
      {basic ? <BasicModeNote /> : <Connection x={x} />}

      <View>
        <SectionTitle title={t("cv.send.files")} link={docs.length > 0 ? t("cv.send.add") : undefined} onLink={() => setAdding(true)} />
        {docs.length === 0 ? (
          <Panel style={{ padding: 20, gap: 16, alignItems: "center" }}>
            <Txt v="secondary" color={c.textSecondary} center room={15}>
              {t("cv.send.none")}
            </Txt>
            <Button kind="tonal" icon="plus" title={t("cv.send.add")} onPress={() => setAdding(true)} style={{ alignSelf: "stretch" }} />
          </Panel>
        ) : (
          <Rows>
            {docs.map((d) => (
              <SentRow key={d.id} doc={d} x={x} onRemove={() => x.choose((now) => now.filter((id) => id !== d.id))} />
            ))}
          </Rows>
        )}
      </View>

      {x.received.length > 0 ? (
        <View>
          <SectionTitle title={t("cv.send.received")} />
          <Rows>
            {x.received.map((r) => (
              <ReceivedRow key={r.id} r={r} onForget={() => x.forget(r.id)} />
            ))}
          </Rows>
        </View>
      ) : null}
      <DocsSheet visible={adding} title={t("cv.send.add")} exclude={chosen} onAdd={(more) => void add(more)} onClose={() => setAdding(false)} />
      {promptSheet}
    </ToolScreen>
  );
}

// ---------------------------------------------------------------------------------------------
// How the computer gets here
// ---------------------------------------------------------------------------------------------

const wifiSettings = () => (isIOS ? openSystemSettings() : void startActivityAsync("android.settings.WIFI_SETTINGS").catch(openSystemSettings));
/** Android has no public way to the hotspot's page; most phones have it under this name. */
const hotspotSettings = () =>
  isIOS
    ? openSystemSettings()
    : void startActivityAsync("android.intent.action.MAIN", { packageName: "com.android.settings", className: "com.android.settings.TetherSettings" })
        .catch(() => startActivityAsync("android.settings.WIRELESS_SETTINGS"))
        .catch(openSystemSettings);

/** Nobody has come in for a while: the usual reason is a Wi-Fi that keeps its guests apart. */
const PATIENCE_MS = 45_000;

function Connection({ x }: { x: Transfer }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [slow, setSlow] = useState(false);
  /** The way in is shown again for a second computer. */
  const [more, setMore] = useState(false);
  const [first] = x.addresses;
  const inside = x.computers.length > 0;
  useEffect(() => {
    setSlow(false);
    if (inside || !first) return;
    const id = setTimeout(() => setSlow(true), PATIENCE_MS);
    return () => clearTimeout(id);
  }, [inside, first?.host]);

  if (x.phase === "idle" || x.phase === "failed")
    return (
      <Panel style={{ paddingHorizontal: 20, paddingBottom: 20 }}>
        <EmptyState compact icon="computer" title={t(x.phase === "idle" ? "cv.send.idle" : "cv.send.failed")}>
          <Button title={t("cv.send.again")} onPress={x.restart} />
        </EmptyState>
      </Panel>
    );
  if (x.phase === "open" && !first)
    return (
      <Panel style={{ paddingHorizontal: 20, paddingBottom: 20 }}>
        <EmptyState compact icon="wifi" title={t("cv.send.noWifi")} body={t("cv.send.noWifi.d")}>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button kind="secondary" title={t("cv.send.hotspot")} onPress={hotspotSettings} style={{ flex: 1 }} />
            <Button title={t("cv.send.wifi")} onPress={wifiSettings} style={{ flex: 1 }} />
          </View>
        </EmptyState>
      </Panel>
    );
  const address = first ? `${first.host}:${x.port}` : "";
  if (inside && !more)
    return (
      <Panel style={{ overflow: "hidden" }}>
        <Press accessibilityRole="button" accessibilityLabel={`${t("cv.send.on", { name: x.computers.join(", ") })}, ${t("cv.send.more")}`} onPress={() => setMore(true)} feedback="highlight" style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 14, paddingLeft: 16, paddingRight: 12 }}>
          <Surface style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: c.successBg, alignItems: "center", justifyContent: "center" }}>
            <Icon name="computer" size={23} color={c.success} />
          </Surface>
          <View style={{ flex: 1, gap: 1 }} accessibilityLiveRegion="polite">
            <Txt v="callout" weight="600" lines={1}>
              {t("cv.send.on", { name: x.computers.join("、") || t("cv.send.computer") })}
            </Txt>
            <Txt v="footnote" color={c.textTertiary} tabular lines={1}>
              {`${address} · ${t("cv.send.code")} ${x.code.slice(0, 3)} ${x.code.slice(3)}`}
            </Txt>
          </View>
          <Icon name="chevronDown" size={22} color={c.textTertiary} />
        </Press>
      </Panel>
    );
  return (
    <View style={{ gap: 14 }}>
      <Computer address={address} code={x.code} hint={t(first?.kind === "hotspot" ? "cv.send.how.hotspot" : "cv.send.how")} computers={x.computers} />
      {x.guessing ? <Banner kind="warning" text={t("cv.send.guessing")} action={{ label: t("cv.send.again"), onPress: x.restart }} /> : null}
      {slow ? <Banner text={t("cv.send.slow")} action={{ label: t("cv.send.hotspot"), onPress: hotspotSettings }} /> : null}
      {first ? (
        <Panel style={{ flexDirection: "row", alignItems: "center", gap: 16, padding: 14 }}>
          <View style={{ borderRadius: radius.md, boxShadow: "0 0 0 1px rgba(16,24,40,0.08)" }}>
            <QrCode text={`http://${address}/#${x.code}`} size={104} label={t("cv.send.qr")} />
          </View>
          <View style={{ flex: 1, gap: 3 }}>
            <Txt v="callout" weight="600">
              {t("cv.send.qr")}
            </Txt>
            <Txt v="footnote" color={c.textSecondary}>
              {t("cv.send.qr.d")}
            </Txt>
          </View>
        </Panel>
      ) : null}
      {/* The hotspot has a password of its own, and nobody else is in it. */}
      {first && first.kind !== "hotspot" ? (
        <Txt v="footnote" color={c.textTertiary} room={16} style={{ paddingHorizontal: 4, marginTop: -4 }}>
          {t("cv.send.plain")}
        </Txt>
      ) : null}
    </View>
  );
}

/** A laptop that shows our page: address where it has to be typed, number where it is asked for. */
function Computer({ address, code, hint, computers }: { address: string; code: string; hint: string; computers: string[] }) {
  const { t } = useApp();
  const { c, scheme } = useTheme();
  const { width } = useWindowDimensions();
  const w = Math.min(width - 2 * pageInset - 22, 420);
  const on = computers.length > 0;
  const box = Math.min(44, Math.floor((w - 16 - 40 - 6 * 5 - 10) / 6));
  return (
    <Panel style={{ alignItems: "center", paddingTop: 20, paddingBottom: 18, gap: 18, backgroundImage: `radial-gradient(circle at 50% 30%, ${alpha(c.primary, scheme === "dark" ? 0.16 : 0.09)} 0%, transparent 70%)` }}>
      <Txt v="callout" color={c.textSecondary} center style={{ paddingHorizontal: 20 }}>
        {hint}
      </Txt>
      <View style={{ alignItems: "center" }}>
        <View style={{ width: w - 24, borderTopLeftRadius: 16, borderTopRightRadius: 16, backgroundColor: c.borderStrong, padding: 7, paddingBottom: 8 }}>
          <View style={{ borderRadius: 10, overflow: "hidden", backgroundColor: c.bgSecondary }}>
            <Surface style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 42, paddingHorizontal: 11, backgroundColor: c.surface }}>
              {[0, 1, 2].map((i) => (
                <View key={i} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.borderStrong }} />
              ))}
              <View style={{ flex: 1, height: 28, marginLeft: 6, borderRadius: 14, backgroundColor: c.bgSecondary, justifyContent: "center", paddingHorizontal: 12 }}>
                <Txt v="callout" weight="600" tabular lines={1} selectable style={{ lineHeight: 22 }}>
                  {address || " "}
                </Txt>
              </View>
            </Surface>
            <View style={{ alignItems: "center", paddingTop: 20, paddingBottom: 24, gap: 16 }}>
              <BrandTile size={34} />
              <View accessible accessibilityLabel={`${t("cv.send.code")} ${code.split("").join(" ")}`} style={{ flexDirection: "row", gap: 5 }}>
                {(code || "      ").split("").map((digit, i) => (
                  <Surface key={i} style={{ width: box, height: Math.round(box * 1.24), marginLeft: i === 3 ? 10 : 0, borderRadius: 10, backgroundColor: c.surface, boxShadow: `0 0 0 1px ${c.border}`, alignItems: "center", justifyContent: "center" }}>
                    <Txt v="title" tabular style={{ fontSize: Math.round(box * 0.6), lineHeight: Math.round(box * 0.82) }}>
                      {digit}
                    </Txt>
                  </Surface>
                ))}
              </View>
            </View>
          </View>
        </View>
        <View style={{ width: w, height: 11, borderTopLeftRadius: 3, borderTopRightRadius: 3, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, backgroundColor: c.borderControl }} />
      </View>
      <Surface on={on ? "surface" : undefined} accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30, paddingHorizontal: 14, borderRadius: 15, backgroundColor: on ? c.successBg : c.bgSecondary }}>
        {on ? <Icon name="check" size={17} color={c.success} /> : <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.textTertiary }} />}
        <Txt v="footnote" weight="600" color={on ? c.success : c.textSecondary} lines={1}>
          {on ? t("cv.send.on", { name: computers[computers.length - 1] || t("cv.send.computer") }) : t("cv.send.waiting")}
        </Txt>
      </Surface>
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------
// Files in both directions
// ---------------------------------------------------------------------------------------------

function Rows({ children }: { children: ReactNode[] }) {
  const { c } = useTheme();
  return (
    <Panel style={{ overflow: "hidden", paddingVertical: 2 }}>
      {children.map((row, i) => (
        <View key={i}>
          {i > 0 ? <View style={{ height: 1, backgroundColor: c.border, marginLeft: 72 }} /> : null}
          {row}
        </View>
      ))}
    </Panel>
  );
}

function FileRow({ left, name, sub, tone, part, right, onPress }: { left: ReactNode; name: string; sub: string; tone?: "ok" | "bad"; part?: number; right: ReactNode; onPress?: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 6 }}>
      <Press accessibilityRole={onPress ? "button" : "text"} accessibilityLabel={`${name}, ${sub}`} disabled={!onPress} onPress={onPress} feedback="highlight" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 14, minHeight: 70, paddingVertical: 9, paddingLeft: 14 }}>
        <View style={{ width: 44, alignItems: "center" }}>{left}</View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="callout" weight="500" lines={2}>
            {name}
          </Txt>
          {part !== undefined ? (
            <View style={{ paddingVertical: 5 }}>
              <ProgressBar value={part} width={170} height={5} />
            </View>
          ) : null}
          <Txt v="footnote" color={tone === "ok" ? c.success : tone === "bad" ? c.danger : c.textTertiary} tabular lines={1}>
            {sub}
          </Txt>
        </View>
      </Press>
      {right}
    </View>
  );
}

function SentRow({ doc, x, onRemove }: { doc: ListedDocument; x: Transfer; onRemove: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const thumb = useThumbUri();
  const s = x.sent[doc.id];
  const sub = s?.state === "running" ? `${Math.round(s.part * 100)}%` : s?.state === "done" ? t("cv.send.taken") : s?.state === "broken" ? t("cv.send.broken") : [t("common.pages", { count: doc.pages }), doc.sizeBytes > 0 ? i18n.bytes(doc.sizeBytes) : null].filter(Boolean).join(" · ");
  return (
    <FileRow
      left={<PaperThumb uri={thumb(doc)} width={38} maxHeight={50} pages={doc.pages} seed={doc.id} />}
      name={doc.title}
      sub={sub}
      tone={s?.state === "done" ? "ok" : s?.state === "broken" ? "bad" : undefined}
      part={s?.state === "running" ? s.part : undefined}
      right={<IconButton icon="close" color={c.textTertiary} label={t("cv.send.remove", { name: doc.title })} onPress={onRemove} size={44} />}
    />
  );
}

function ReceivedRow({ r, onForget }: { r: Received; onForget: () => void }) {
  const { t, i18n, settings, update } = useApp();
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  const file = { uri: r.uri, name: r.name, mime: mimeOf(r.name) };
  const save = async () => {
    setBusy(true);
    try {
      const to = (await saveToFolder([file], settings.saveFolder))?.folder;
      if (!to) return;
      update((s) => ({ ...s, saveFolder: to }));
      toast(t("rs.saved", { name: to.name }), { tone: "success" });
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(false);
    }
  };
  const sub = r.state === "coming" ? `${i18n.bytes(r.bytes)} / ${i18n.bytes(r.total)}` : r.state === "storing" ? t("cv.send.storing") : r.state === "stored" ? t("cv.send.stored") : r.state === "broken" ? t("cv.send.broken") : i18n.bytes(r.total);
  return (
    <FileRow
      left={
        <Surface style={{ width: 38, height: 46, borderRadius: 8, backgroundColor: c.primarySubtle, alignItems: "center", justifyContent: "center" }}>
          <Icon name={r.state === "stored" ? "check" : "doc"} size={22} color={c.primaryText} />
        </Surface>
      }
      name={r.name}
      sub={sub}
      tone={r.state === "stored" ? "ok" : r.state === "broken" ? "bad" : undefined}
      part={r.state === "coming" ? (r.total > 0 ? r.bytes / r.total : 0) : undefined}
      onPress={r.state === "stored" ? () => router.push(`/document/${r.docId}` as never) : r.state === "file" ? () => void openWith(file).then((ok) => (ok ? undefined : toast(t("rs.noApp"), { tone: "warning" }))) : undefined}
      right={
        r.state === "stored" ? (
          <Icon name="chevron" size={20} color={c.textTertiary} style={{ marginRight: 10 }} />
        ) : r.state === "file" ? (
          <Button size="sm" kind="tonal" title={t("cv.send.keep")} loading={busy} onPress={() => void save()} style={{ marginRight: 8 }} />
        ) : r.state === "broken" ? (
          <IconButton icon="close" color={c.textTertiary} label={t("cv.send.remove", { name: r.name })} onPress={onForget} size={44} />
        ) : null
      }
    />
  );
}
