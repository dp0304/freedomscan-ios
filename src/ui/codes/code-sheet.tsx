/**
 * What a code says and what can be done with it. The one thing people most likely want is the large
 * button; nothing happens before it is pressed. Links show where they really go.
 */
import { countryName } from "@freedomscan/i18n";
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Share, View } from "react-native";
import { inspectAddress, type AddressWarning } from "../../lib/codes/address.ts";
import type { CodeContent } from "../../lib/codes/content.ts";
import { dayAndClock } from "../../lib/codes/when.ts";
import { actOnCode, joinWifi, searchFor } from "../../native/codes.ts";
import { useApp } from "../../state/app.tsx";
import { HueTile } from "../art.tsx";
import { toastError } from "../errors.ts";
import { ActivityIndicator, Surface } from "../ground.tsx";
import { Icon, type IconName } from "../icons.tsx";
import { Button, Sheet, Txt } from "../kit.tsx";
import { Press } from "../press.tsx";
import { radius, useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import { kindName, KINDS, payName } from "./kinds.ts";

export interface OpenCode {
  text: string;
  content: CodeContent;
}

/** These come before the button, and the button gets quiet. */
const SERIOUS: readonly AddressWarning[] = ["blocked", "disguise", "lookalike", "userinfo", "ip", "program"];

export function CodeSheet({ code, onClose, onMake, onDelete }: { code: OpenCode | null; onClose: () => void; /** Make a new code of the same content. */ onMake?: (text: string) => void; /** Out of the history. */ onDelete?: () => void }) {
  const { t } = useApp();
  // Stays while the sheet slides away.
  const last = useRef({ code, onDelete });
  if (code) last.current = { code, onDelete };
  const { code: shown, onDelete: drop } = last.current;
  if (!shown) return null;
  const { content, text } = shown;
  return (
    <Sheet
      visible={code !== null}
      onClose={onClose}
      title={kindName(t, content.kind)}
      closeLabel={t("common.close")}
      header={
        <View accessible accessibilityRole="header" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <HueTile icon={KINDS[content.kind].icon} hue={KINDS[content.kind].hue} size={30} />
          <Txt v="headline" lines={1} style={{ flex: 1 }}>
            {kindName(t, content.kind)}
          </Txt>
        </View>
      }
    >
      <Body key={text} code={shown} onClose={onClose} onMake={onMake} onDelete={drop} />
    </Sheet>
  );
}

function Body({ code, onClose, onMake, onDelete }: { code: OpenCode; onClose: () => void; onMake?: (text: string) => void; onDelete?: () => void }) {
  const app = useApp();
  const { t } = app;
  const { content: c, text } = code;
  const [busy, setBusy] = useState(false);
  const [copied, copy] = useCopy();

  /** The system's window opens over a sheet that is gone. */
  const leaveThen = (fn: () => Promise<boolean>) => {
    onClose();
    setTimeout(() => {
      void fn()
        .then((ok) => (ok ? undefined : toast(t("cd.noApp"), { tone: "warning" })))
        .catch((e: unknown) => toastError(t, e));
    }, 340);
  };
  const go = () => leaveThen(() => actOnCode(c));
  const share = () => {
    onClose();
    setTimeout(() => void Share.share({ message: text }).catch(() => undefined), 340);
  };
  const plain = plainText(c, text, t, app.i18n);
  const main = mainAction(c);
  const facts = c.kind === "url" ? inspectAddress(c.url) : null;
  const serious = facts?.warnings.some((w) => SERIOUS.includes(w)) ?? false;

  const join = async () => {
    if (c.kind !== "wifi") return;
    setBusy(true);
    try {
      const r = await joinWifi(c);
      if (r === "no") return;
      onClose();
      toast(r === "saved" ? t("cd.wifi.saved", { name: c.ssid }) : t("cd.wifi.copied"), { tone: "success" });
    } catch (e) {
      toastError(t, e);
    } finally {
      setBusy(false);
    }
  };

  const more: SmallProps[] = [
    { icon: copied === "all" ? "check" : "copy", label: copied === "all" ? t("cd.copied") : t("common.copy"), on: copied === "all", onPress: () => copy("all", plain) },
    ...(c.kind === "otp" ? [] : [{ icon: "share" as const, label: t("common.share"), onPress: share }]),
    ...(c.kind === "text" || c.kind === "invoice" || c.kind === "boarding" ? [{ icon: "search" as const, label: t("common.search"), onPress: () => leaveThen(() => searchFor(plain.slice(0, 300))) }] : []),
    ...(onMake && c.kind !== "otp" && c.kind !== "pay" && c.kind !== "boarding" ? [{ icon: "qrCode" as const, label: t("cd.again"), onPress: () => onMake(text) }] : []),
    ...(onDelete ? [{ icon: "trash" as const, label: t("common.delete"), onPress: onDelete }] : []),
  ];

  return (
    <View style={{ gap: 18, paddingTop: 2, paddingBottom: 4 }}>
      <Content content={c} copied={copied} onCopy={copy} onAct={leaveThen} />
      {main && !(facts?.warnings.includes("blocked") ?? false) ? (
        <Button
          kind={serious ? "secondary" : "hero"}
          icon={main.icon}
          title={serious ? t("cd.url.anyway") : t(main.label)}
          loading={busy}
          onPress={c.kind === "wifi" ? () => void join() : go}
        />
      ) : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        {more.map((m) => (
          <Small key={m.icon} {...m} />
        ))}
      </View>
    </View>
  );
}

function mainAction(c: CodeContent): { icon: IconName; label: string } | null {
  switch (c.kind) {
    case "url":
      return { icon: "externalLink", label: "cd.do.url" };
    case "wifi":
      return { icon: "wifi", label: "cd.do.wifi" };
    case "contact":
      return { icon: "personAdd", label: "cd.do.contact" };
    case "email":
      return { icon: "mail", label: "cd.do.email" };
    case "phone":
      return { icon: "phone", label: "cd.do.phone" };
    case "sms":
      return { icon: "sms", label: "cd.do.sms" };
    case "event":
      return { icon: "calendar", label: "cd.do.event" };
    case "place":
      return { icon: "location", label: "cd.do.place" };
    case "product":
    case "book":
      return { icon: "search", label: "cd.do.find" };
    case "pay":
      return c.link ? { icon: "externalLink", label: "cd.do.pay" } : null;
    case "otp":
      return { icon: "externalLink", label: "cd.do.otp" };
    case "app":
      return { icon: "externalLink", label: "cd.do.app" };
    case "invoice":
    case "boarding":
    case "text":
      return null;
  }
}

/** What "copy" gives: the useful part, not the code's own spelling. */
function plainText(c: CodeContent, text: string, t: ReturnType<typeof useApp>["t"], i18n: ReturnType<typeof useApp>["i18n"]): string {
  const join = (rows: (string | undefined | null | false)[]) => rows.filter(Boolean).join("\n");
  switch (c.kind) {
    case "wifi":
      return c.password ?? c.ssid;
    case "contact":
      return join([c.name, c.company !== c.name && c.company, c.title, ...c.phones, ...c.emails, c.address, c.url, c.note]);
    case "email":
      return c.to;
    case "phone":
      return c.number;
    case "sms":
      return join([c.number, c.body]);
    case "event":
      return join([c.title, c.start && whenText(c.start, i18n), c.place, c.note]);
    case "place":
      return join([c.label, `${c.lat}, ${c.lon}`]);
    case "product":
      return c.digits;
    case "book":
      return c.isbn;
    case "invoice":
      return join([c.invoice.number, c.invoice.date, c.invoice.amount !== undefined && String(c.invoice.amount), c.invoice.sellerTaxId && `${t("cd.inv.seller")} ${c.invoice.sellerTaxId}`, ...(c.invoice.items ?? []).map((i) => `${i.name} ${i.quantity} × ${i.unitPrice}`)]);
    case "pay":
      return join([c.to, c.account, c.amount && `${c.currency ?? ""} ${c.amount}`.trim(), c.note]) || text;
    case "boarding":
      return join([c.name, ...c.flights.map((f) => [f.flight, `${f.from} → ${f.to}`, f.date, f.seat, f.booking].filter(Boolean).join(" "))]);
    case "otp":
    case "app":
    case "url":
    case "text":
      return text;
  }
}

function whenText(time: string, i18n: ReturnType<typeof useApp>["i18n"]): string {
  const [day, clock] = dayAndClock(time);
  return [i18n.date(day, "long"), clock].filter(Boolean).join(" ");
}

// The content by kind ------------------------------------------------------------------------------------

function Content({ content: c, copied, onCopy, onAct }: { content: CodeContent; copied: string | null; onCopy: (key: string, text: string) => void; onAct: (fn: () => Promise<boolean>) => void }) {
  const { t, i18n, locale } = useApp();
  const { c: color } = useTheme();
  const row = (key: string, label: string, value: string | undefined | null, o: { secret?: boolean; icon?: IconName; act?: CodeContent; big?: boolean } = {}) =>
    value ? <Fact key={key} label={label} value={value} secret={o.secret} copied={copied === key} icon={o.icon} onPress={() => (o.act ? onAct(() => actOnCode(o.act as CodeContent)) : onCopy(key, value))} act={o.act !== undefined} /> : null;
  switch (c.kind) {
    case "url":
      return <Address url={c.url} />;
    case "wifi":
      return (
        <Head title={c.ssid} note={t(c.security === "nopass" ? "cd.wifi.open" : `cd.wifi.${c.security}`)}>
          <Facts>{row("pw", t("cd.wifi.password"), c.password, { secret: true })}</Facts>
          {c.security === "nopass" ? <Note icon="info" text={t("cd.wifi.open.d")} /> : null}
        </Head>
      );
    case "contact":
      return (
        <Head title={c.name} note={[c.title, c.company !== c.name ? c.company : null].filter(Boolean).join(" · ")}>
          <Facts>
            {c.phones.map((p, i) => row(`p${i}`, t("cd.k.phone"), p, { icon: "phone", act: { kind: "phone", number: p } }))}
            {c.emails.map((m, i) => row(`m${i}`, t("cd.k.email"), m, { icon: "mail", act: { kind: "email", to: m } }))}
            {row("adr", t("cd.address"), c.address)}
            {row("url", t("cd.website"), c.url)}
            {row("note", t("cd.note"), c.note)}
          </Facts>
        </Head>
      );
    case "email":
      return (
        <Head title={c.to}>
          <Facts>
            {row("s", t("cd.subject"), c.subject)}
            {row("b", t("cd.message"), c.body)}
          </Facts>
        </Head>
      );
    case "phone":
      return <Head title={c.number} tabular />;
    case "sms":
      return (
        <Head title={c.number} tabular>
          <Facts>{row("b", t("cd.message"), c.body)}</Facts>
        </Head>
      );
    case "event":
      return (
        <Head title={c.title || t("cd.k.event")}>
          <Facts>
            {row("from", t("cd.event.from"), c.start ? whenText(c.start, i18n) : null)}
            {row("to", t("cd.event.to"), c.end ? whenText(c.end, i18n) : null)}
            {row("place", t("cd.k.place"), c.place)}
            {row("note", t("cd.note"), c.note)}
          </Facts>
        </Head>
      );
    case "place":
      return <Head title={c.label ?? `${c.lat}, ${c.lon}`} note={c.label ? `${c.lat}, ${c.lon}` : undefined} tabular={!c.label} />;
    case "product":
      return <Head title={c.digits} tabular note={c.country ? t("cd.product.from", { place: placeName(c.country, t, locale) }) : undefined} />;
    case "book":
      return <Head title={c.isbn} tabular note="ISBN" />;
    case "invoice": {
      const v = c.invoice;
      const tw = v.format === "tw_einvoice";
      return (
        <Head title={c.half ? t("cd.inv.half") : v.amount !== undefined ? i18n.money(v.amount, tw ? "TWD" : "CNY") : (v.number ?? "")} note={v.amount !== undefined ? t(v.amountIncludesTax ? "cd.inv.total" : "cd.inv.net") : undefined} tabular={!c.half}>
          {c.half ? <Note icon="info" text={t("cd.inv.half.d")} /> : null}
          <Facts>
            {row("no", t("cd.inv.number"), tw ? v.number?.replace(/^([A-Z]{2})(\d+)$/, "$1-$2") : v.number)}
            {row("date", t("cd.inv.date"), v.date ? i18n.date(v.date, "long") : null)}
            {row("code", t("cd.inv.code"), v.code)}
            {row("seller", t("cd.inv.seller"), v.sellerTaxId)}
            {row("buyer", t("cd.inv.buyer"), v.buyerTaxId)}
            {row("check", t(tw ? "cd.inv.random" : "cd.inv.check"), v.checkCode)}
          </Facts>
          {v.items && v.items.length > 0 ? (
            <View style={{ borderRadius: radius.md, backgroundColor: color.bg, paddingHorizontal: 14, paddingVertical: 10, gap: 8 }}>
              {v.items.map((x, i) => (
                <View key={i} style={{ flexDirection: "row", gap: 12 }}>
                  <Txt v="secondary" lines={2} style={{ flex: 1 }}>
                    {x.name}
                  </Txt>
                  <Txt v="secondary" color={color.textSecondary} tabular>
                    {`${i18n.number(x.quantity)} × ${i18n.number(x.unitPrice)}`}
                  </Txt>
                </View>
              ))}
            </View>
          ) : null}
        </Head>
      );
    }
    case "pay":
      return (
        <Head title={c.to ?? payName(t, c)} note={c.to ? payName(t, c) : undefined}>
          <Facts>
            {row("sum", t("cd.pay.amount"), c.amount ? moneyOf(c.amount, c.currency, i18n) : null)}
            {row("acc", t("cd.pay.account"), c.account)}
            {row("note", t("cd.note"), c.note)}
          </Facts>
          <Note icon="warning" tone="warning" text={c.link ? t("cd.pay.check") : t("cd.pay.scan")} />
        </Head>
      );
    case "boarding":
      return (
        <Head title={c.name}>
          {c.flights.map((f) => (
            <View key={`${f.flight}${f.from}`} style={{ borderRadius: radius.md, backgroundColor: color.bg, padding: 14, gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Txt v="title" tabular>
                  {f.from}
                </Txt>
                <View style={{ flex: 1, height: 1, backgroundColor: color.borderStrong }} />
                <Icon name="passport" size={18} color={color.textSecondary} />
                <View style={{ flex: 1, height: 1, backgroundColor: color.borderStrong }} />
                <Txt v="title" tabular>
                  {f.to}
                </Txt>
              </View>
              <View style={{ flexDirection: "row", gap: 16, flexWrap: "wrap" }}>
                {[
                  [t("cd.fly.no"), f.flight],
                  [t("cd.fly.date"), f.date ? i18n.date(f.date, "medium") : undefined],
                  [t("cd.fly.seat"), f.seat],
                  [t("cd.fly.booking"), f.booking],
                ].map(([label, value]) =>
                  value ? (
                    <View key={label} style={{ gap: 2 }}>
                      <Txt v="caption" color={color.textSecondary}>
                        {label as string}
                      </Txt>
                      <Txt v="subhead" weight="600" tabular>
                        {value}
                      </Txt>
                    </View>
                  ) : null,
                )}
              </View>
            </View>
          ))}
        </Head>
      );
    case "otp":
      return (
        <Head title={c.issuer ?? c.account ?? t("cd.k.otp")} note={c.issuer ? c.account : undefined}>
          <Note icon="warning" tone="warning" text={t("cd.otp.d")} />
        </Head>
      );
    case "app":
      return (
        <Head title={c.link.split(":")[0] ?? ""}>
          <Txt v="secondary" color={color.textSecondary} lines={4} selectable>
            {c.link}
          </Txt>
        </Head>
      );
    case "text":
      return (
        <View style={{ borderRadius: radius.md, backgroundColor: color.bg, paddingHorizontal: 16, paddingVertical: 14 }}>
          <Txt v="body" selectable>
            {c.text.trim()}
          </Txt>
        </View>
      );
  }
}

const moneyOf = (amount: string, currency: string | undefined, i18n: ReturnType<typeof useApp>["i18n"]): string => {
  const n = Number(amount);
  return Number.isFinite(n) && currency && /^[A-Z]{3}$/.test(currency) ? i18n.money(n, currency) : [amount, currency].filter(Boolean).join(" ");
};
/** Hermes knows no country names of its own. */
function placeName(code: string, t: ReturnType<typeof useApp>["t"], locale: ReturnType<typeof useApp>["locale"]): string {
  const shared = countryName(code, locale);
  return shared === code ? t(`cd.at.${code}`) : shared;
}

/** The site large, the rest of the address small, and what is odd about it. */
function Address({ url }: { url: string }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const a = inspectAddress(url);
  const long = a.after.length > 60;
  return (
    <View style={{ gap: 14 }}>
      <Press accessibilityRole={long ? "button" : "text"} accessibilityLabel={url} disabled={!long} ripple={false} onPress={() => setOpen(!open)} style={{ gap: 4 }}>
        <Txt v="title" lines={3} style={{ fontSize: 24, lineHeight: 32 }}>
          {a.before ? <Txt v="title" color={c.textTertiary} weight="500" style={{ fontSize: 24, lineHeight: 32 }}>{a.before}</Txt> : null}
          {a.site}
        </Txt>
        {a.after ? (
          <Txt v="footnote" color={c.textSecondary} lines={open ? 12 : 2}>
            {a.after}
          </Txt>
        ) : null}
      </Press>
      {a.warnings.map((w) => (
        <Note key={w} icon={SERIOUS.includes(w) ? "warning" : w === "short" ? "info" : "lock"} tone={SERIOUS.includes(w) ? "danger" : "neutral"} text={t(`cd.url.${w}`, { site: a.site })} />
      ))}
    </View>
  );
}

function Head({ title, note, tabular, children }: { title: string; note?: string; tabular?: boolean; children?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 3 }}>
        <Txt v="title" lines={3} tabular={tabular} selectable style={{ fontSize: 24, lineHeight: 32 }}>
          {title}
        </Txt>
        {note ? (
          <Txt v="secondary" color={c.textSecondary} lines={2}>
            {note}
          </Txt>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function Facts({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  const rows = (Array.isArray(children) ? (children as ReactNode[]).flat() : [children]).filter(Boolean);
  if (rows.length === 0) return null;
  return (
    <View style={{ borderRadius: radius.md, backgroundColor: c.bgSecondary, overflow: "hidden" }}>
      {rows.map((r, i) => (
        <View key={i}>
          {i > 0 ? <View style={{ height: 1, marginLeft: 16, backgroundColor: c.border }} /> : null}
          {r}
        </View>
      ))}
    </View>
  );
}

/** One thing with its name. A tap copies it, or does what the glyph on the right says. */
function Fact({ label, value, secret, icon, act, copied, onPress }: { label: string; value: string; secret?: boolean; icon?: IconName; act: boolean; copied: boolean; onPress: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const hidden = secret && !open;
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Press accessibilityRole="button" accessibilityLabel={`${label}, ${hidden ? t("cd.hidden") : value}`} accessibilityHint={act ? undefined : t("common.copy")} onPress={onPress} style={{ flex: 1, minHeight: 56, paddingLeft: 16, paddingRight: 12, paddingVertical: 9, flexDirection: "row", alignItems: "center", gap: 12, overflow: "hidden" }}>
        <View style={{ flex: 1, gap: 1 }}>
          <Txt v="caption" color={c.textSecondary} style={{ letterSpacing: 0 }}>
            {copied ? t("cd.copied") : label}
          </Txt>
          <Txt v="body" lines={4} tabular={/^[\d\s+().-]+$/.test(value)}>
            {hidden ? "•".repeat(Math.min(12, value.length)) : value}
          </Txt>
        </View>
        <Icon name={copied ? "check" : (icon ?? "copy")} size={19} color={copied ? c.success : icon ? c.primary : c.textTertiary} />
      </Press>
      {secret ? (
        <Press accessibilityRole="button" accessibilityLabel={t(open ? "cd.hide" : "cd.show")} onPress={() => setOpen(!open)} style={{ width: 48, height: 48, marginRight: 4, borderRadius: 24, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          <Icon name={open ? "eyeOff" : "eye"} size={20} color={c.textSecondary} />
        </Press>
      ) : null}
    </View>
  );
}

function Note({ icon, text, tone = "neutral" }: { icon: IconName; text: string; tone?: "neutral" | "warning" | "danger" }) {
  const { c } = useTheme();
  const fg = tone === "danger" ? c.danger : tone === "warning" ? c.warning : c.textSecondary;
  return (
    <Surface on={tone === "danger" ? "surface" : (tone === "warning" ? "surface" : undefined)} collapsable={false} accessibilityRole={tone === "danger" ? "alert" : undefined} style={{ flexDirection: "row", gap: 10, borderRadius: radius.md, paddingHorizontal: tone === "neutral" ? 0 : 14, paddingVertical: tone === "neutral" ? 0 : 12, backgroundColor: tone === "danger" ? c.dangerBg : tone === "warning" ? c.warningBg : "transparent" }}>
      <Icon name={icon} size={18} color={fg} style={{ marginTop: 2 }} />
      <Txt v="secondary" color={tone === "neutral" ? c.textSecondary : c.text} style={{ flex: 1 }}>
        {text}
      </Txt>
    </Surface>
  );
}

interface SmallProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  on?: boolean;
  busy?: boolean;
}
function Small({ icon, label, onPress, on, busy }: SmallProps) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ busy: Boolean(busy) }} disabled={busy} onPress={onPress} style={{ flex: 1, minHeight: 62, borderRadius: radius.md, backgroundColor: c.bgSecondary, alignItems: "center", justifyContent: "center", gap: 5, overflow: "hidden", paddingHorizontal: 4 }}>
      {busy ? <ActivityIndicator size={20} color={c.primary} /> : <Icon name={icon} size={21} color={on ? c.success : c.text} />}
      <Txt v="caption" lines={1} color={on ? c.success : c.textSecondary} style={{ letterSpacing: 0 }}>
        {label}
      </Txt>
    </Press>
  );
}

/** Copies, and says so in the place that was tapped: a toast would lie behind the sheet. */
function useCopy(): [string | null, (key: string, text: string) => void] {
  const [key, setKey] = useState<string | null>(null);
  const clock = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (clock.current && clearTimeout(clock.current)), []);
  return [
    key,
    (k, text) => {
      void Clipboard.setStringAsync(text);
      setKey(k);
      if (clock.current) clearTimeout(clock.current);
      clock.current = setTimeout(() => setKey(null), 1600);
    },
  ];
}
