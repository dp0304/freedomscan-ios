/**
 * Sheets that open from anywhere: where a tool's page comes from, everything you can do with a
 * document, and sharing. Mounted once in the root layout.
 */
import { TRASH_RETENTION_DAYS } from "@freedomscan/schema";
import { router, usePathname } from "expo-router";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { docLineText } from "../lib/doc-line.ts";
import { moveToTrash, renameDocument, restoreFromTrash, updateDocumentMeta } from "../lib/library/documents.ts";
import type { DocumentRecord } from "../lib/library/types.ts";
import { safeFileName } from "../lib/pipeline/document.ts";
import { tool, type SourceKind, type ToolId } from "../lib/tools.ts";
import { organizer } from "../native/organize.ts";
import { sharePdf } from "../native/share.ts";
import { useApp } from "../state/app.tsx";
import { useLibraryQuery } from "../state/hooks.ts";
import { ArtIcon, Panel, SectionTitle, ToolGrid, ToolTile } from "./art.tsx";
import { ask } from "./ask.tsx";
import { cameIn, DocName, ownDay, useThumbUri } from "./doc-row.tsx";
import { TagSheet, TextSheet } from "./edit-sheets.tsx";
import { toastError } from "./errors.ts";
import { Icon, type IconName } from "./icons.tsx";
import { BAR_LABEL, Button, IconButton, Sheet, Txt } from "./kit.tsx";
import { openCamera, openToolOn } from "./navigate.ts";
import { PaperThumb } from "./paper.tsx";
import { Press } from "./press.tsx";
import { sheets, type OpenSheet } from "./sheet-store.ts";
import { radius, useTheme } from "./theme.ts";
import { toast } from "./toast.tsx";

export function SheetHost() {
  const open = useSyncExternalStore(sheets.subscribe, sheets.get);
  // Keep the last content while the sheet slides away.
  const [last, setLast] = useState<OpenSheet | null>(null);
  useEffect(() => {
    if (open) setLast(open);
  }, [open]);
  // A screen opened from outside (a reminder, a shared file, a link) is not to be covered by the sheet of the one before.
  const path = usePathname();
  useEffect(() => sheets.close, [path]);
  const shown = open ?? last;
  if (!shown) return null;
  switch (shown.kind) {
    case "source":
      return <SourceSheet key={`s-${shown.tool}`} id={shown.tool} visible={open !== null} />;
    case "doc":
      return <DocSheet key={`d-${shown.id}`} id={shown.id} visible={open !== null} />;
    case "share":
      return <ShareSheet key={`x-${shown.id}`} id={shown.id} visible={open !== null} />;
  }
}

// ---------------------------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------------------------

const SOURCE_ICON: Record<SourceKind, ToolId> = { camera: "scan", photos: "import_images", library: "pages", files: "import_files" };

function SourceSheet({ id, visible }: { id: ToolId; visible: boolean }) {
  const { t } = useApp();
  const { c } = useTheme();
  const def = tool(id);
  const from = def.open.kind === "source" ? def.open.from : [];
  const pick = (s: SourceKind) => {
    const open = def.open;
    if (open.kind !== "source") return;
    sheets.close();
    if (s === "camera") openCamera(open.mode ?? "document", { then: id });
    else if (s === "library") router.push({ pathname: "/pick", params: { tool: id, ...(open.many ? { many: "1" } : {}) } } as never);
    else router.push({ pathname: "/import", params: { from: s, then: id, ...(open.many ? { many: "1" } : {}) } } as never);
  };
  const rows: SourceKind[][] = [];
  for (let i = 0; i < from.length; i += 2) rows.push(from.slice(i, i + 2));
  return (
    <Sheet
      visible={visible}
      onClose={sheets.close}
      title={t(`tool2.${id}`)}
      closeLabel={t("common.close")}
      background={c.bg}
      header={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <ArtIcon name={id} size={44} />
          <View style={{ flex: 1 }}>
            <Txt v="headline" header lines={1} style={{ fontSize: 18 }}>
              {t(`tool2.${id}`)}
            </Txt>
            <Txt v="footnote" color={c.textSecondary} lines={1}>
              {t(`tool2.${id}.d`)}
            </Txt>
          </View>
        </View>
      }
    >
      <View style={{ gap: 10, paddingTop: 6, paddingBottom: 4 }}>
        {rows.map((row) => (
          <View key={row.join()} style={{ flexDirection: "row", gap: 10 }}>
            {row.map((s) => (
              <SourceCard key={s} source={s} onPress={() => pick(s)} />
            ))}
          </View>
        ))}
      </View>
    </Sheet>
  );
}

function SourceCard({ source, onPress }: { source: SourceKind; onPress: () => void }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  return (
    <Press ground="surface"
      accessibilityRole="button"
      accessibilityLabel={`${t(`src.${source}`)}, ${t(`src.${source}.d`)}`}
      onPress={onPress}
      style={{ flex: 1, minHeight: 116, borderRadius: radius.card, backgroundColor: c.surface, boxShadow: shadow.sm, padding: 14, justifyContent: "space-between", overflow: "hidden" }}
    >
      <ArtIcon name={SOURCE_ICON[source]} size={42} />
      <View>
        <Txt v="callout" weight="600" lines={1}>
          {t(`src.${source}`)}
        </Txt>
        <Txt v="label" color={c.textSecondary} lines={1} style={{ fontWeight: "400" }}>
          {t(`src.${source}.d`)}
        </Txt>
      </View>
    </Press>
  );
}

// ---------------------------------------------------------------------------------------------
// Document menu
// ---------------------------------------------------------------------------------------------

function useDoc(id: string): DocumentRecord | null {
  const { library } = useApp();
  return useLibraryQuery(async () => (library ? await library.repo.getDocument(id) : null), [library, id], null);
}

/** Everything that takes the document out of the app or turns it into another file. */
const OUT: readonly ToolId[] = ["word", "excel", "ppt", "pages_to_images", "long_image", "to_album", "print", "send_pc"];
const SMART: readonly ToolId[] = ["text", "translate", "summary", "ask", "compare", "no_handwriting", "flatten", "retouch", "formula", "invoice", "statement", "tamper", "proofread", "coedit", "collage", "mistakes"];
const MANAGE: readonly ToolId[] = ["pages", "sign", "fill_form", "watermark", "edit_text", "erase", "merge", "split", "compress", "encrypt", "redact", "remind"];

/** What one opens a document's menu for most: plain glyphs, so that the coloured tools below stay the tools. */
function QuickAction({ icon, label, danger, onPress }: { icon: IconName; label: string; danger?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} ripple="borderless" scaleOnAndroid style={{ flex: 1, alignItems: "center", gap: 6, paddingVertical: 12 }}>
      <Icon name={icon} size={24} color={danger ? c.danger : c.text} />
      <Txt v="label" center lines={1} color={danger ? c.danger : c.text} maxScale={BAR_LABEL} fit style={{ fontSize: 12.5, letterSpacing: 0 }}>
        {label}
      </Txt>
    </Press>
  );
}

/** Picture, name and the first facts of a document: the head of its menu and of the share sheet. */
export function DocHeader({ doc, onTag, onInfo }: { doc: DocumentRecord; onTag?: () => void; onInfo?: () => void }) {
  const { t, i18n } = useApp();
  const { c } = useTheme();
  const uri = useThumbUri();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
      <View style={{ width: 48, height: 58, alignItems: "center", justifyContent: "center" }}>
        <PaperThumb uri={uri(doc)} width={46} maxHeight={56} seed={doc.id} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <DocName line={docLineText(doc, "document_date")} v="callout" weight="600" />
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4 }}>
          <Txt v="label" color={c.textTertiary} tabular lines={1} style={{ fontWeight: "400", flexShrink: 1 }}>
            {[doc.documentDate ? ownDay(i18n, doc.documentDate) : cameIn(i18n, doc.capturedAt), t("common.pages", { count: doc.pages }), doc.sizeBytes ? i18n.bytes(doc.sizeBytes) : null].filter(Boolean).join(" · ")}
          </Txt>
          {onTag ? (
            <Press accessibilityRole="button" accessibilityLabel={t("ds.tag")} onPress={onTag} hitSlop={12} ripple={false} style={{ borderRadius: 9, backgroundColor: c.bgSecondary, paddingHorizontal: 8, paddingVertical: 2, flexShrink: 1 }}>
              <Txt v="label" color={c.textSecondary} lines={1}>
                {doc.tags.length > 0 ? doc.tags.map((x) => `#${x}`).join(" ") : `${t("ds.tag")} +`}
              </Txt>
            </Press>
          ) : null}
        </View>
      </View>
      {onInfo ? <IconButton icon="info" label={t("ds.info")} onPress={onInfo} size={32} color={c.textSecondary} /> : null}
    </View>
  );
}

function DocSheet({ id, visible }: { id: string; visible: boolean }) {
  const { t, deps, refresh, syncReminders } = useApp();
  const { c } = useTheme();
  const doc = useDoc(id);
  const [mode, setMode] = useState<"menu" | "rename" | "tags">("menu");
  const go = (fn: () => void) => () => {
    sheets.close();
    fn();
  };
  const onTool = (x: ToolId) => go(() => openToolOn(x, id))();
  if (!doc || !deps) return null;

  const run = (work: Promise<unknown>) => void work.then(refresh, (e: unknown) => toastError(t, e));
  const trash = async () => {
    await moveToTrash(doc.id, deps);
    refresh();
    void syncReminders();
    toast(t("status.movedToTrash", { days: TRASH_RETENTION_DAYS }), { label: t("common.undo"), onPress: () => void restoreFromTrash(doc.id, deps).then(refresh) });
  };

  if (mode === "rename")
    return (
      <TextSheet
        visible={visible}
        title={t("common.rename")}
        initial={doc.title}
        onClose={sheets.close}
        onSave={(title) => {
          organizer.decided(id, { title: true });
          run(renameDocument(id, title, safeFileName(title), deps));
        }}
      />
    );
  if (mode === "tags") return <TagSheet visible={visible} tags={doc.tags} onClose={sheets.close} onChange={(tags) => run(updateDocumentMeta(id, { tags }, deps))} />;

  return (
    <Sheet visible={visible} onClose={sheets.close} title={doc.title} closeLabel={t("common.close")} background={c.bg} header={<DocHeader doc={doc} onTag={() => setMode("tags")} onInfo={go(() => router.push(`/doc/${id}/info` as never))} />}>
      <View style={{ gap: 20, paddingTop: 10, paddingBottom: 8 }}>
        <Panel style={{ flexDirection: "row", paddingHorizontal: 4 }}>
          <QuickAction icon="share" label={t("common.share")} onPress={() => sheets.open({ kind: "share", id })} />
          <QuickAction icon="edit" label={t("ds.edit")} onPress={go(() => router.push(`/doc/${id}/edit` as never))} />
          <QuickAction icon="rename" label={t("common.rename")} onPress={() => setMode("rename")} />
          <QuickAction icon="move" label={t("ds.move")} onPress={go(() => router.push({ pathname: "/move", params: { ids: id } } as never))} />
          <QuickAction icon="trash" label={t("common.delete")} danger onPress={go(() => void trash().catch((e: unknown) => toastError(t, e)))} />
        </Panel>
        <MenuGroup title={t("ds.out")}>
          <ToolGrid tools={OUT} size={42} onTool={onTool} />
        </MenuGroup>
        <MenuGroup title={t("ds.smart")}>
          <ToolGrid tools={SMART} size={42} onTool={onTool} />
        </MenuGroup>
        <MenuGroup title={t("ds.manage")}>
          <ToolGrid tools={MANAGE} size={42} onTool={onTool} />
        </MenuGroup>
      </View>
    </Sheet>
  );
}

function MenuGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View>
      <SectionTitle title={title} />
      <Panel style={{ paddingVertical: 14, paddingHorizontal: 4 }}>{children}</Panel>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------
// Share
// ---------------------------------------------------------------------------------------------

/** The PDF is what nearly everybody sends: it is the button. These are the other forms, and the other ways out. */
const SHARE_AS: readonly { id: ToolId; key: string }[] = [
  { id: "pages_to_images", key: "sh.images" },
  { id: "long_image", key: "sh.long" },
  { id: "word", key: "sh.word" },
  { id: "excel", key: "sh.excel" },
  { id: "ppt", key: "sh.ppt" },
  { id: "text", key: "sh.text" },
  { id: "compress", key: "sh.small" },
  { id: "encrypt", key: "sh.locked" },
];
const SHARE_TO: readonly ToolId[] = ["to_album", "send_pc", "print"];

function ShareSheet({ id, visible }: { id: string; visible: boolean }) {
  const { t } = useApp();
  const { c, shadow } = useTheme();
  // With large type a name beside its picture breaks before the last character: it goes below, like those above.
  const stacked = useWindowDimensions().fontScale > 1.15;
  const doc = useDoc(id);
  const app = useApp();
  if (!doc) return null;
  const run = (x: ToolId) => {
    sheets.close();
    openToolOn(x, doc.id);
  };
  const pdf = () => {
    sheets.close();
    const go = () => void sharePdf(app, doc.id).catch((e: unknown) => toastError(t, e));
    if (doc.sensitivity !== "sensitive") return go();
    ask(t("error.shareSensitive"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("error.shareSensitive.shareAnyway"), onPress: go },
    ]);
  };
  const rows: (typeof SHARE_AS)[number][][] = [];
  for (let i = 0; i < SHARE_AS.length; i += 4) rows.push(SHARE_AS.slice(i, i + 4));
  return (
    <Sheet visible={visible} onClose={sheets.close} title={t("common.share")} closeLabel={t("common.close")} background={c.bg} header={<DocHeader doc={doc} />}>
      <View style={{ gap: 12, paddingTop: 10, paddingBottom: 8 }}>
        <Button icon="share" title={t("sh.sendPdf")} onPress={pdf} />
        <Panel style={{ paddingVertical: 16, paddingHorizontal: 4, gap: 14 }}>
          {rows.map((row) => (
            <View key={row.map((r) => r.id).join()} style={{ flexDirection: "row" }}>
              {row.map((r) => (
                <ToolTile key={r.id} id={r.id} size={44} label={t(r.key)} style={{ flex: 1, paddingVertical: 0 }} onPress={() => run(r.id)} />
              ))}
            </View>
          ))}
        </Panel>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {SHARE_TO.map((x) => (
            <Press ground="surface" key={x} accessibilityRole="button" accessibilityLabel={t(`tool2.${x}`)} onPress={() => run(x)} style={{ flex: 1, flexDirection: stacked ? "column" : "row", alignItems: "center", justifyContent: "center", gap: stacked ? 4 : 8, minHeight: 56, paddingHorizontal: 8, paddingVertical: stacked ? 10 : 8, borderRadius: radius.lg, backgroundColor: c.surface, boxShadow: shadow.sm, overflow: "hidden" }}>
              <ArtIcon name={x} size={28} />
              <Txt v="label" center={stacked} lines={2} style={{ fontSize: 13, letterSpacing: 0, flexShrink: 1 }}>
                {t(`tool2.${x}`)}
              </Txt>
            </Press>
          ))}
        </View>
      </View>
    </Sheet>
  );
}
