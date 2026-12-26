/**
 * Résumés, letters and forms from templates (簡歷模板): choose a design, write, take it along as a
 * PDF or a Word file. `?tab=documents` starts with the letters.
 */
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { firstValues, isFilled, kindOf, type PaperKind } from "../../src/lib/papers/form.ts";
import { pageLang } from "../../src/lib/pictures/lang.ts";
import { newId } from "../../src/lib/ids.ts";
import { isoDate } from "../../src/lib/time.ts";
import { deviceCountry } from "../../src/native/country.ts";
import { drafts, putDraft, type PaperDraft } from "../../src/native/drafts.ts";
import { useApp } from "../../src/state/app.tsx";
import { PaperEditor } from "../../src/ui/papers/editor.tsx";
import { PaperGallery } from "../../src/ui/papers/gallery.tsx";

export default function Resume() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const { locale } = useApp();
  const [kind, setKind] = useState<PaperKind>(tab === "documents" ? "document" : "resume");
  const [open, setOpen] = useState<{ draft: PaperDraft; fresh: boolean } | null>(null);

  const start = (template: string, from: PaperDraft | null) => {
    const now = new Date();
    if (from) {
      // The same content in another design.
      const draft = { ...from, template, accent: undefined, updatedAt: now.toISOString() };
      putDraft(draft);
      return setOpen({ draft, fresh: false });
    }
    const before = drafts(kindOf(template)).find((d) => d.template === template);
    const { values, known } = firstValues(template, { today: isoDate(now), country: deviceCountry() ?? null, last: before?.values });
    const draft: PaperDraft = { id: newId(), template, lang: before?.lang ?? pageLang(locale), values, updatedAt: now.toISOString(), ...(before?.era ? { era: before.era } : {}), ...(before?.sign ? { sign: before.sign } : {}), ...(before?.seal ? { seal: before.seal } : {}) };
    setOpen({ draft, fresh: !known });
  };

  if (open) return <PaperEditor key={open.draft.id} initial={open.draft} fresh={open.fresh} onBack={() => setOpen(null)} />;
  return <PaperGallery kind={kind} onKind={setKind} onStart={start} onOpen={(draft) => setOpen({ draft, fresh: !isFilled(draft.values) })} />;
}
