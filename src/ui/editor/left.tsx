/** Edits that wait: the way out of one that is not saved, the way back into it, and the word about it on the document. */
import { router } from "expo-router";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { marksOf, stillFits, type EditNote } from "../../lib/edit-note.ts";
import type { DocState } from "../../native/docs.ts";
import { dropEdit, useLeftEdits } from "../../native/edit-notes.ts";
import { useApp, type AppContextValue } from "../../state/app.tsx";
import { ArtIcon } from "../art.tsx";
import { ask } from "../ask.tsx";
import { toastError } from "../errors.ts";
import { goBack } from "../nav-bar.tsx";
import { Notice } from "../notice.tsx";
import { toast } from "../toast.tsx";
import type { Editor } from "./use-editor.ts";

type T = AppContextValue["t"];

/** What was not saved the last time is on the pages again, as soon as they are `ready` for it. */
export function useGoOn(ed: Editor | null | undefined, ready: boolean, before?: (n: EditNote) => void): void {
  const { t } = useApp();
  const waits = ready ? ed?.left : null;
  const word = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!ed || !waits) return;
    before?.(waits);
    ed.resume();
    word.current = toast(t("el.back"), { action: { label: t("el.no"), onPress: ed.startOver } });
  }, [waits]);
  // Its answer works in this editor only: over the screen after it, the message would promise what it can't do.
  useEffect(() => () => word.current?.(), []);
}

/** Out of an edit that is not saved: keep it for later, throw it away, or stay. */
export function askToLeaveEdit(t: T, ed: Editor): void {
  const leave = (later: boolean) => (ed.end(later) ? goBack() : toastError(t, new Error("ENOSPC: the edit could not be kept")));
  ask(t("el.leave"), t("el.leave.d"), [
    { text: t("uf.later"), onPress: () => leave(true) },
    { text: t("uf.discard"), style: "destructive", onPress: () => leave(false) },
    { text: t("ed.leave.no"), style: "cancel" },
  ]);
}

/** What was being done, as the tool's own picture. */
export const leftArt = (n: Pick<EditNote, "kind">) => <ArtIcon name={n.kind === "fill" ? "fill_form" : "edit_text"} size={36} />;

export const goOnEditing = (n: Pick<EditNote, "docId" | "kind" | "page">): void => router.push({ pathname: `/doc/[id]/${n.kind}`, params: { id: n.docId, page: n.page } });

export function throwEditAway(t: T, n: EditNote): void {
  toast(t("el.gone"), { label: t("common.undo"), onPress: dropEdit(n) });
}

/** On the document itself: the same card as on the home screen. */
export function LeftEditNotice({ docId, state }: { docId: string; state: DocState }) {
  const { t, i18n } = useApp();
  const mine = useLeftEdits().filter((n) => n.docId === docId);
  if (mine.length === 0) return null;
  const marks = marksOf(state);
  return mine
    .filter((n) => stillFits(n, marks))
    .map((n) => (
      <View key={n.kind} style={{ flexDirection: "row" }}>
        <Notice art={leftArt(n)} wide title={t(`el.${n.kind}`)} body={t("el.at", { when: i18n.moment(n.at) })} action={{ label: t("uf.go"), onPress: () => goOnEditing(n) }} onPress={() => goOnEditing(n)} onClose={() => throwEditAway(t, n)} closeLabel={t("uf.drop")} />
      </View>
    ));
}
