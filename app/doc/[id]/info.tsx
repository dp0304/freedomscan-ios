/**
 * Everything about a document besides its pages: name, kind, folder, what was read on it, reminders,
 * the file, and every earlier version. With `pick=card` it asks which ID card this is first.
 */
import { countryOf, typedNumber } from "@freedomscan/core";
import { fieldValueCodes } from "@freedomscan/i18n";
import { DOCUMENT_FIELDS, type Field } from "@freedomscan/schema";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { atStart } from "../../../src/lib/i18n/index.ts";
import { renameDocument, updateDocumentMeta, type MetaPatch } from "../../../src/lib/library/documents.ts";
import { fieldRows, safeFileName, type FieldRow } from "../../../src/lib/pipeline/document.ts";
import { sameReminder } from "../../../src/lib/reminders.ts";
import { CARD_TYPES } from "../../../src/lib/smart.ts";
import { isoDate } from "../../../src/lib/time.ts";
import { useDocs, type DocVersion } from "../../../src/native/docs.ts";
import { organizer } from "../../../src/native/organize.ts";
import { allowReminders, changeReminders } from "../../../src/native/reminders.ts";
import { labelsOf } from "../../../src/native/quick-save.ts";
import { useApp, useSyncState } from "../../../src/state/app.tsx";
import { useDocument, usePageUri } from "../../../src/state/docs.ts";
import { useLibraryQuery } from "../../../src/state/hooks.ts";
import { HueTile, Panel, SectionTitle } from "../../../src/ui/art.tsx";
import { ask } from "../../../src/ui/ask.tsx";
import { useColumn } from "../../../src/ui/column.tsx";
import { copyWords } from "../../../src/ui/copy.ts";
import { ChoiceSheet, DateSheet, TagSheet, TextSheet, TypeSheet } from "../../../src/ui/edit-sheets.tsx";
import { toastError } from "../../../src/ui/errors.ts";
import { docTypeHue, docTypeIcon } from "../../../src/ui/glyphs.ts";
import { Icon } from "../../../src/ui/icons.tsx";
import { Banner, Button, IconButton, StatusPill, TextLink, Txt } from "../../../src/ui/kit.tsx";
import { NavBar, useUnder } from "../../../src/ui/nav-bar.tsx";
import { PaperThumb } from "../../../src/ui/paper.tsx";
import { Press } from "../../../src/ui/press.tsx";
import { ReminderLine, ReminderSheet, type ReminderAt } from "../../../src/ui/reminders.tsx";
import { RuleLink } from "../../../src/ui/rules/rule-note.tsx";
import { SyncBadge } from "../../../src/ui/sync-badge.tsx";
import { pageInset, useTheme } from "../../../src/ui/theme.ts";
import { toast } from "../../../src/ui/toast.tsx";

/** Of a long history the last steps are what somebody goes back to. */
const SHOWN_VERSIONS = 3;

/** Kept as the letters of a passport, written as the name. */
const COUNTRIES: ReadonlySet<string> = new Set(["nationality", "issuingCountry", "country"]);
/** Instead of one of the words on offer. */
const OWN_WORDS = "\u0000own";

/** `typed`: a value there are words for, written freely all the same. */
type Open = null | "name" | "type" | "card" | "date" | "tags" | "field" | { field: string; typed?: true } | { reminder: ReminderAt };

export default function DocumentInfo() {
  const { id, pick, remind } = useLocalSearchParams<{ id: string; pick?: string; remind?: string }>();
  const app = useApp();
  const { t, i18n, library, deps, refresh, syncReminders, settings } = app;
  const syncState = useSyncState(id);
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { side } = useColumn();
  const docs = useDocs();
  const open = useDocument(id);
  const thumb = usePageUri(id, open?.state.pages[0], "thumb");
  const [sheet, setSheet] = useState<Open>(pick === "card" ? "card" : remind === "new" ? { reminder: "new" } : null);
  const [reveal, setReveal] = useState(false);
  const [allVersions, setAllVersions] = useState(false);
  const { under, onScroll } = useUnder();
  const rev = open?.state.rev;
  const versions = useLibraryQuery(async () => (rev === undefined ? [] : docs.versions(id).catch(() => [])), [id, rev], [] as DocVersion[]);

  if (!open || !library || !deps) return <View style={{ flex: 1, backgroundColor: c.bg }} />;
  const { doc, state } = open;
  const labels = labelsOf(i18n, doc.type);
  const rows = fieldRows(doc.meta, labels, { reveal });
  const close = () => setSheet(null);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      refresh();
      void syncReminders();
    } catch (e) {
      toastError(t, e);
    }
  };
  const patch = (p: MetaPatch) => run(() => updateDocumentMeta(id, { ...p, needsReview: false }, deps));
  const setField = (key: string, value: Field["value"]) => {
    const has = doc.meta.fields.some((f) => f.key === key);
    const fields = has
      ? doc.meta.fields.map((f) => (f.key === key ? { ...f, value, confirmed: true, confidence: 1 } : f))
      : [...doc.meta.fields, { key, value, confidence: 1, confirmed: true }];
    void patch({ fields });
  };
  const kindOf = (key: string) => DOCUMENT_FIELDS[doc.type]?.find((f) => f.key === key)?.kind;
  const missing = (DOCUMENT_FIELDS[doc.type] ?? []).filter((f) => !doc.meta.fields.some((x) => x.key === f.key));
  const editing = typeof sheet === "object" && sheet && "field" in sheet ? sheet.field : null;
  const reminders = doc.meta.reminders;
  const waiting = reminders.some((r) => r.enabled !== false && r.dueDate >= isoDate());
  const current = editing ? doc.meta.fields.find((f) => f.key === editing)?.value : null;
  const word = (value: string) => (editing ? labels.choice?.(editing, value) : null) ?? value;
  const codes = editing && !(typeof sheet === "object" && sheet && "typed" in sheet) ? fieldValueCodes(doc.type, editing) : [];
  const numeric = editing !== null && ["money", "number"].includes(kindOf(editing) ?? "");
  const restore = (v: DocVersion) =>
    ask(t("di.version", { number: v.number }), t("di.restore.body"), [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("di.restore"), onPress: () => void run(async () => (await docs.restoreVersion(id, v.number), toast(t("di.restored", { number: v.number }), { tone: "success" }))) },
    ]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <NavBar title={t("di.title")} line={under} />
      <ScrollView onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 4, paddingBottom: insets.bottom + 40, gap: 26 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: "row", alignItems: "center", gap: 16, paddingVertical: 4 }}>
          <View style={{ width: 84, height: 104, alignItems: "center", justifyContent: "center" }}>
            <PaperThumb uri={thumb} width={78} maxHeight={100} pages={state.pages.length} seed={doc.id} aspect={state.pages[0] ? state.pages[0].width / state.pages[0].height : undefined} />
          </View>
          <View style={{ flex: 1, gap: 8, alignItems: "flex-start" }}>
            <Txt v="title" lines={3} selectable style={{ fontSize: 20 }}>
              {doc.title}
            </Txt>
            <Button kind="tonal" size="sm" icon="rename" title={t("dp.rename")} onPress={() => setSheet("name")} />
          </View>
        </View>

        <View>
          <SectionTitle title={t("di.about")} />
          <Panel style={{ overflow: "hidden" }}>
            <InfoRow label={t("di.type")} value={i18n.docType(doc.type)} left={<HueTile icon={docTypeIcon(doc.type)} hue={docTypeHue(doc.type)} size={26} />} onPress={() => setSheet("type")} />
            <Line />
            <InfoRow label={t("di.date")} value={doc.documentDate ? i18n.date(doc.documentDate) : t("di.noDate")} dim={!doc.documentDate} onPress={() => setSheet("date")} />
            <Line />
            <InfoRow label={t("di.folder")} value={doc.folderPath.split("/").join(" › ")} onPress={() => router.push({ pathname: "/move", params: { ids: id } } as never)} />
            <RuleLink doc={doc} />
            <Line />
            <InfoRow label={t("di.tags")} value={doc.tags.length > 0 ? doc.tags.map((x) => `#${x}`).join("  ") : t("m.doc.addTag")} dim={doc.tags.length === 0} onPress={() => setSheet("tags")} />
          </Panel>
        </View>

        <View>
          <SectionTitle title={t("dp.found")} right={rows.some((r) => r.sensitive) ? <TextLink label={t(reveal ? "di.hide" : "di.show")} onPress={() => setReveal(!reveal)} /> : null} />
          <Panel style={{ overflow: "hidden" }}>
            {rows.length === 0 ? (
              <Txt v="secondary" color={c.textTertiary} style={{ padding: 16 }}>
                {t("di.noFields")}
              </Txt>
            ) : (
              rows.map((r, i) => (
                <View key={r.key}>
                  {i > 0 ? <Line /> : null}
                  <FieldLine row={r} onEdit={() => setSheet({ field: r.key })} />
                </View>
              ))
            )}
            {missing.length > 0 ? (
              <>
                <Line />
                <AddLine label={t("di.addField")} onPress={() => setSheet("field")} />
              </>
            ) : null}
          </Panel>
        </View>

        <View>
          <SectionTitle title={t("di.reminders")} />
          {waiting && !settings.notifications.granted ? (
            <View style={{ marginBottom: 10 }}>
              <Banner kind="warning" text={t("rm.off")} action={{ label: t("rm.on"), onPress: () => void allowReminders(app, true) }} />
            </View>
          ) : null}
          <Panel style={{ overflow: "hidden" }}>
            {reminders.map((r, i) => (
              <View key={`${r.kind}.${r.fieldKey ?? i}`}>
                <ReminderLine
                  spec={r}
                  onPress={() => setSheet({ reminder: i })}
                  onToggle={(enabled) => void changeReminders(app, id, (now) => now.map((x) => (sameReminder(x, r) ? { ...x, enabled } : x))).catch((e: unknown) => toastError(t, e))}
                />
                <Line />
              </View>
            ))}
            <AddLine label={t("rm.add")} onPress={() => setSheet({ reminder: "new" })} />
          </Panel>
        </View>

        <View>
          <SectionTitle title={t("di.file")} />
          <Panel style={{ overflow: "hidden" }}>
            <InfoRow label={t("di.fileName")} value={doc.fileName} selectable />
            <Line />
            <InfoRow label={t("di.size")} value={[i18n.bytes(doc.sizeBytes), t("common.pages", { count: doc.pages })].join(" · ")} />
            <Line />
            <InfoRow label={t("di.added")} value={i18n.date(doc.capturedAt)} />
            {syncState ? (
              <>
                <Line />
                <InfoRow label={`${t("m.sync.title")} · ${i18n.storage(settings.sync?.kind ?? "device")}`} right={<SyncBadge state={syncState} />} onPress={syncState === "conflict" ? () => router.push({ pathname: "/conflict/[id]", params: { id } }) : undefined} />
              </>
            ) : null}
          </Panel>
        </View>

        {versions.length > 0 ? (
          <View>
            <SectionTitle title={t("di.history")} />
            <Panel style={{ overflow: "hidden" }}>
              {(allVersions || versions.length <= SHOWN_VERSIONS + 1 ? versions : versions.slice(0, SHOWN_VERSIONS)).map((v, i) => (
                <View key={v.number}>
                  {i > 0 ? <Line inset={74} /> : null}
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 72, paddingLeft: 16, paddingRight: 12, paddingVertical: 10 }}>
                    <View style={{ width: 44, height: 52, alignItems: "center", justifyContent: "center" }}>
                      <PaperThumb uri={v.thumb ? docs.uri(v.thumb) : null} width={40} maxHeight={50} seed={`${id}-${v.number}`} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Txt v="callout" weight="500" lines={1}>
                        {[t("di.version", { number: v.number }), v.label === "blank" ? t("exam.blank") : v.label === "original" ? t("exam.original") : v.label].filter(Boolean).join(" · ")}
                      </Txt>
                      <Txt v="footnote" color={c.textTertiary} lines={1} tabular>
                        {[atStart(i18n.moment(v.createdAt)), t("common.pages", { count: v.pages })].join(" · ")}
                      </Txt>
                    </View>
                    {v.current ? (
                      <View style={{ paddingRight: 8 }}>
                        <StatusPill tone="info" label={t("di.current")} />
                      </View>
                    ) : (
                      <View style={{ flexDirection: "row", alignItems: "center", marginLeft: -8 }}>
                        <IconButton icon="compare" label={`${t("df.version")}: ${t("di.version", { number: v.number })}`} size={44} color={c.textSecondary} onPress={() => router.push({ pathname: "/doc/[id]/compare", params: { id, version: String(v.number) } } as never)} />
                        <Button kind="text" size="sm" title={t("di.restore")} style={{ paddingHorizontal: 10 }} onPress={() => restore(v)} />
                      </View>
                    )}
                  </View>
                </View>
              ))}
              {!allVersions && versions.length > SHOWN_VERSIONS + 1 ? (
                <>
                  <Line />
                  <Press accessibilityRole="button" onPress={() => setAllVersions(true)} feedback="highlight" style={{ minHeight: 50, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 }}>
                    <Txt v="secondary" weight="500" color={c.textSecondary}>
                      {t("di.allVersions", { count: versions.length })}
                    </Txt>
                  </Press>
                </>
              ) : null}
            </Panel>
            <Txt v="footnote" color={c.textTertiary} style={{ marginTop: 10, paddingHorizontal: 4 }}>
              {t("di.history.note")}
            </Txt>
          </View>
        ) : null}
      </ScrollView>

      <TextSheet
        visible={sheet === "name"}
        title={t("dp.rename")}
        initial={doc.title}
        onClose={close}
        onSave={(v) => {
          organizer.decided(id, { title: true });
          void run(() => renameDocument(id, v, safeFileName(v), deps));
        }}
      />
      <TypeSheet
        visible={sheet === "type" || sheet === "card"}
        title={sheet === "card" ? t("di.pickCard") : t("m.review.chooseType")}
        value={doc.type}
        {...(sheet === "card" ? { types: CARD_TYPES } : {})}
        onClose={close}
        onSave={(type) => {
          organizer.decided(id, { type: true });
          void patch({ type }).then(() => {
            if (pick === "card") toast(t("di.inWallet"), { tone: "success" });
          });
        }}
      />
      <DateSheet visible={sheet === "date"} title={t("di.date")} value={doc.documentDate} onClose={close} onSave={(d) => void patch({ documentDate: d })} />
      <TagSheet visible={sheet === "tags"} tags={doc.tags} onClose={close} onChange={(tags) => void patch({ tags })} />
      <DateSheet
        visible={editing !== null && kindOf(editing) === "date"}
        title={editing ? i18n.field(editing, doc.type) : ""}
        value={typeof current === "string" ? current.slice(0, 10) : null}
        onClose={close}
        onSave={(d) => editing && setField(editing, d)}
      />
      <ChoiceSheet
        visible={editing !== null && codes.length > 0}
        title={editing ? i18n.field(editing, doc.type) : ""}
        value={typeof current === "string" ? current : null}
        options={[...codes, ...(typeof current === "string" && current && !codes.includes(current) ? [current] : [])].map((v) => ({ value: v, label: word(v) })).concat({ value: OWN_WORDS, label: t("di.ownWords") })}
        onClose={close}
        onPick={(v) => editing && (v === OWN_WORDS ? setSheet({ field: editing, typed: true }) : setField(editing, v))}
      />
      <TextSheet
        visible={editing !== null && codes.length === 0 && kindOf(editing) !== "date"}
        title={editing ? i18n.field(editing, doc.type) : ""}
        initial={current === null || current === undefined ? "" : Array.isArray(current) ? current.join(", ") : typeof current === "string" ? word(current) : String(current)}
        keyboardType={numeric ? "decimal-pad" : undefined}
        allowEmpty
        check={(v) => (numeric && typedNumber(v, i18n.locale) === null ? t("fi.e.number") : null)}
        onClose={close}
        onSave={(v) => {
          if (!editing) return;
          if (v === "") setField(editing, null);
          else if (numeric) setField(editing, typedNumber(v, i18n.locale));
          else if (kindOf(editing) === "list") setField(editing, v.split(/[,，、]\s*/).filter(Boolean));
          else setField(editing, (COUNTRIES.has(editing) && countryOf(v)?.iso3) || v);
        }}
      />
      <ReminderSheet doc={doc} at={typeof sheet === "object" && sheet && "reminder" in sheet ? sheet.reminder : null} onClose={close} />
      <ChoiceSheet visible={sheet === "field"} title={t("di.addField")} options={missing.map((f) => ({ value: f.key, label: i18n.field(f.key, doc.type) }))} onClose={close} onPick={(k) => setSheet({ field: k })} />
    </View>
  );
}

function Line({ inset = 16 }: { inset?: number }) {
  const { c } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: inset }} />;
}

function AddLine({ label, onPress }: { label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} feedback="highlight" style={{ minHeight: 50, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16 }}>
      <Icon name="plus" size={20} color={c.primary} />
      <Txt v="callout" color={c.primary}>
        {label}
      </Txt>
    </Press>
  );
}

function InfoRow({ label, value, dim, left, right, onPress, selectable }: { label: string; value?: string; dim?: boolean; left?: React.ReactNode; right?: React.ReactNode; onPress?: () => void; selectable?: boolean }) {
  const { c } = useTheme();
  const body = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14, minHeight: 52, paddingHorizontal: 16, paddingVertical: 10 }}>
      <Txt v="secondary" color={c.textSecondary}>
        {label}
      </Txt>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
        {left}
        {value !== undefined ? (
          <Txt v="secondary" weight="500" color={dim ? c.textTertiary : c.text} lines={3} selectable={selectable} style={{ textAlign: "right", flexShrink: 1 }}>
            {value}
          </Txt>
        ) : null}
        {right}
        {onPress ? <Icon name="chevron" size={18} color={c.textTertiary} /> : null}
      </View>
    </View>
  );
  if (!onPress) return body;
  return (
    <Press accessibilityRole="button" accessibilityLabel={[label, value].filter(Boolean).join(", ")} onPress={onPress} feedback="highlight">
      {body}
    </Press>
  );
}

/** One value that was read on the page: tap to correct it, or copy it. */
function FieldLine({ row, onEdit }: { row: FieldRow; onEdit: () => void }) {
  const { t } = useApp();
  const { c } = useTheme();
  const plain = row.value === null || row.value === undefined ? "" : Array.isArray(row.value) ? row.value.join(", ") : row.coded ? row.display : String(row.value);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 8 }}>
      <Press accessibilityRole="button" accessibilityLabel={`${row.label}, ${row.display || "—"}`} onPress={onEdit} feedback="highlight" style={{ flex: 1, minHeight: 60, justifyContent: "center", paddingLeft: 16, paddingVertical: 9, gap: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Txt v="label" color={c.textTertiary} lines={1}>
            {row.label}
          </Txt>
          {row.needsConfirm ? <StatusPill tone="warning" label={t("di.check")} /> : null}
        </View>
        <Txt v="callout" weight="500" tabular>
          {row.display || "—"}
        </Txt>
      </Press>
      {plain ? <IconButton icon="copy" label={t("di.copy", { name: row.label })} size={40} color={c.textTertiary} onPress={() => void copyWords(plain, t("di.copied"))} /> : null}
    </View>
  );
}
