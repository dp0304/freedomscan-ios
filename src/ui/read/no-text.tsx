/** Nothing to work with: no words on the pages, words in a script that takes a download first, or pages that could not be read, which can be tried again. */
import type { DocText } from "../../state/doc-text.ts";
import { useApp } from "../../state/app.tsx";
import { Button, EmptyState } from "../kit.tsx";
import { ScriptCard, useScriptOffer } from "./script-offer.tsx";

export function NoText({ text, body, compact = true }: { text: DocText; body?: string; compact?: boolean }) {
  const { t } = useApp();
  const offer = useScriptOffer(text.pages.map((p) => p.ocr?.layout?.wants).find(Boolean), text.docId);
  // (Between the download and the second reading there is nothing to say.)
  if (offer) return offer.here ? null : <ScriptCard offer={offer} />;
  if (text.failed.size === 0) return <EmptyState icon="text" compact={compact} title={t("aix.ask.notext")} body={body ?? t("aix.wd.notext.d")} />;
  return (
    <EmptyState icon="text" compact={compact} title={t("rd.failed", { count: text.failed.size })}>
      <Button kind="tonal" size="sm" icon="refresh" title={t("common.retry")} onPress={text.again} style={{ alignSelf: "center" }} />
    </EmptyState>
  );
}
