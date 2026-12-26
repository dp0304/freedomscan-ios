/**
 * Move or copy documents (`ids`) into a folder, or pages (`doc`, `keys`) into a new document or an
 * existing one.
 */
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { moveDocument, updateDocumentMeta } from "../src/lib/library/documents.ts";
import type { DocumentRecord, FolderRecord, ListedDocument } from "../src/lib/library/types.ts";
import type { Proposal } from "../src/lib/rules.ts";
import { useDocs } from "../src/native/docs.ts";
import { rules } from "../src/native/rules.ts";
import { useApp } from "../src/state/app.tsx";
import { useLibraryQuery } from "../src/state/hooks.ts";
import { useColumn } from "../src/ui/column.tsx";
import { DocPicker, FolderPicker } from "../src/ui/doc-picker.tsx";
import { toastError, Told } from "../src/ui/errors.ts";
import { BottomBar, Button, Segmented } from "../src/ui/kit.tsx";
import { goBack, NavBar, useUnder } from "../src/ui/nav-bar.tsx";
import { offerRule } from "../src/ui/rules/offer.ts";
import { pageInset, useTheme } from "../src/ui/theme.ts";
import { toast } from "../src/ui/toast.tsx";

const list = (v: string | undefined) => (v ?? "").split(",").filter(Boolean);

export default function Move() {
  const params = useLocalSearchParams<{ ids?: string; doc?: string; keys?: string }>();
  const { t, i18n, library, deps, refresh } = useApp();
  const { c } = useTheme();
  const docs = useDocs();
  const pages = list(params.keys);
  const ids = params.doc ? [params.doc] : list(params.ids);
  const [how, setHow] = useState<"move" | "copy">("move");
  const [to, setTo] = useState<"new" | "doc">("new");
  const [folder, setFolder] = useState<FolderRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const { side } = useColumn();
  const { under, onScroll } = useUnder();
  const from = useLibraryQuery(
    async () => (library ? (await Promise.all(ids.map((id) => library.repo.getDocument(id)))).filter((d): d is DocumentRecord => d !== null) : []),
    [library, params.ids, params.doc],
    [] as DocumentRecord[],
  );
  const here = from.length > 0 && from.every((d) => d.folderPath === from[0]?.folderPath) ? (from[0]?.folderPath ?? null) : null;
  const chosen = folder?.path ?? (pages.length > 0 ? here : null);

  /** `fn` returns the name of the place, and what there is to ask about it. */
  const run = async (fn: () => Promise<{ name: string; proposal?: Proposal | null }>) => {
    if (busy) return;
    setBusy(true);
    try {
      const { name, proposal } = await fn();
      refresh();
      goBack();
      if (proposal) offerRule(i18n, proposal);
      else toast(t(how === "move" ? "mv.movedTo" : "mv.copiedTo", { name }), { tone: "success" });
    } catch (e) {
      setBusy(false);
      toastError(t, e);
    }
  };
  const target = async (): Promise<FolderRecord> => {
    const f = folder ?? (chosen && library ? await library.repo.findFolderByPath(chosen) : null);
    if (!f) throw new Told(t("cv.err.folder"));
    return f;
  };

  const toFolder = () =>
    run(async () => {
      const f = await target();
      if (pages.length > 0) {
        const doc = from[0] as DocumentRecord;
        await docs[how === "move" ? "movePages" : "copyPages"](doc.id, pages, { newTitle: doc.title, folder: f });
        return { name: f.name };
      }
      if (how === "copy") {
        for (const d of from) await docs.duplicate(d.id, { folder: f });
        return { name: f.name };
      }
      const moved = from.filter((d) => d.folderPath !== f.path);
      if (deps)
        for (const d of moved) {
          await moveDocument(d.id, f, deps);
          // Whoever puts it somewhere has sorted it.
          if (d.needsReview) await updateDocumentMeta(d.id, { needsReview: false }, deps);
        }
      // The third receipt of a shop in the same folder: from now on the app can do that.
      return { name: f.name, proposal: await rules.moved(moved, f) };
    });
  const toDocument = (d: ListedDocument) =>
    run(async () => {
      const at = (await docs.state(d.id)).pages.length;
      await docs[how === "move" ? "movePages" : "copyPages"](ids[0] as string, pages, { docId: d.id, at });
      return { name: d.title };
    });

  const switches = (
    <View style={{ gap: 12 }}>
      <Segmented<"move" | "copy">
        value={how}
        onChange={setHow}
        options={[
          { value: "move", label: t("mv.move") },
          { value: "copy", label: t("mv.copy") },
        ]}
      />
      {pages.length > 0 ? (
        <Segmented<"new" | "doc">
          value={to}
          onChange={setTo}
          options={[
            { value: "new", label: t("mv.newDoc") },
            { value: "doc", label: t("mv.toDoc") },
          ]}
        />
      ) : null}
    </View>
  );
  const what = pages.length > 0 ? `${from[0]?.title ?? ""} · ${t("mv.pages", { count: pages.length })}` : from.length > 1 ? t("dl.count", { count: from.length }) : from[0]?.title;
  const bar = <NavBar title={t(how === "move" ? "mv.title" : "mv.copyTitle")} subtitle={what} line={under} />;

  if (pages.length > 0 && to === "doc")
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        {bar}
        <DocPicker onPick={(d) => void toDocument(d)} exclude={ids[0]} header={switches} onScroll={onScroll} />
      </View>
    );
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {bar}
      <ScrollView keyboardShouldPersistTaps="handled" onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: pageInset + side, paddingTop: 8, paddingBottom: 24, gap: 16 }}>
        {switches}
        <FolderPicker value={chosen} current={here} onChange={setFolder} />
      </ScrollView>
      <BottomBar>
        <Button
          title={`${t(how === "move" ? "mv.move" : "mv.copy")}${chosen ? ` › ${chosen.split("/").pop()}` : ""}`}
          loading={busy}
          disabled={!chosen || (how === "move" && pages.length === 0 && chosen === here)}
          onPress={() => void toFolder()}
        />
      </BottomBar>
    </View>
  );
}
