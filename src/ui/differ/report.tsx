/** The result to take along: a PDF with every place cut out of both papers, or a plain list. */
import type { Change } from "@freedomscan/core/compare";
import { router } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { countKinds, numberingOf, plainChange, sentenceOf, startOf, type Side, type Told } from "../../lib/differ.ts";
import { cutOf, REPORT_PICTURES, reportHtml, type ReportCut, type ReportHead, type ReportPart } from "../../lib/differ-report.ts";
import { MIME } from "../../native/deliver.ts";
import { pagePicture } from "../../native/differ.ts";
import { dataUri, htmlToPdf } from "../../native/html-pdf.ts";
import { cutQuestions } from "../../native/mistakes.ts";
import { shareFiles } from "../../native/share.ts";
import { keepPdf } from "../../native/text-doc.ts";
import { useApp } from "../../state/app.tsx";
import { copyWords } from "../copy.ts";
import { toastError } from "../errors.ts";
import { MenuList, Sheet } from "../kit.tsx";
import { BusyOverlay } from "../progress.tsx";
import { maySend } from "../sensitive.ts";
import { toast } from "../toast.tsx";
import { useWhen, useWhere, type Papers } from "./parts.tsx";

type Cuts = Map<string, Partial<Record<Side, ReportCut>>>;

/** Each page is opened once, however much there is on it. */
async function cutOut(papers: Papers, changes: readonly Change[], o: { signal: AbortSignal; onProgress: (value: number) => void }): Promise<Cuts> {
  const jobs = new Map<string, { side: Side; page: number; cuts: { id: string; box: ReportCut["marks"][number]; marks: ReportCut["marks"] }[] }>();
  for (const x of changes.slice(0, REPORT_PICTURES))
    for (const side of ["a", "b"] as const) {
      const n = x[side].places[0]?.page;
      const page = n === undefined ? undefined : papers[side].state.pages[n - 1];
      if (n === undefined || !page) continue;
      const job = jobs.get(`${side}${n}`) ?? { side, page: n, cuts: [] };
      jobs.set(`${side}${n}`, job);
      job.cuts.push({ id: x.id, ...cutOf(x[side].places.filter((p) => p.page === n).map((p) => p.box), page.width / Math.max(1, page.height), startOf(x, side)) });
    }
  const out: Cuts = new Map();
  let done = 0;
  for (const { side, page, cuts } of jobs.values()) {
    const paper = papers[side];
    const uri = await pagePicture(paper, paper.state.pages[page - 1]!);
    const made = await cutQuestions(uri, cuts.map(({ id, box }) => ({ id, box })), { signal: o.signal });
    for (const { id, marks } of cuts) {
      const piece = made.find((m) => m.id === id);
      if (piece) out.set(id, { ...out.get(id), [side]: { src: await dataUri(piece.original.uri, 900, o.signal), marks } });
    }
    o.onProgress(++done / jobs.size);
  }
  return out;
}

export function useReport({ papers, told }: { papers: Papers | null; told: Told | null }): { open: () => void; ui: ReactNode } {
  const app = useApp();
  const { t, i18n, locale } = app;
  const when = useWhen(true);
  const where = useWhere();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState<{ value: number | null } | null>(null);
  const stopper = useRef<AbortController | null>(null);
  if (!papers || !told) return { open: () => undefined, ui: null };

  const two = papers.a.doc.id === papers.b.doc.id;
  const docs = two ? [papers.a.doc] : [papers.a.doc, papers.b.doc];
  const name = t("df.report.name", { title: papers.b.doc.title });
  const head = (x: Change) => t("df.head", { of: t(`df.of.${x.of}`), is: t(`df.is.${x.kind}`) });
  const kinds = countKinds(told.sure).map((k) => `${t(`df.of.${k.of}`)} ${i18n.number(k.count)}`).join(" · ");
  const verdict = told.sure.length > 0 ? t("df.differs", { count: told.sure.length }) : told.moved.length > 0 ? t("df.moved", { count: told.moved.length }) : told.doubt.length > 0 ? t("df.maybe") : t("df.same");

  /** All in one line: 第七條 → 第六條、第八條 → 第七條 */
  const numbers = told.numbering.map((x) => numberingOf(x)).map((x) => `${x.old} → ${x.now}`).join(t("df.and"));

  const list = (): string => {
    let n = 0;
    const row = (x: Change) => t("df.list.row", { n: ++n, where: where(x), head: head(x), text: plainChange(x) });
    return [
      t("df.result"),
      ...(["a", "b"] as const).map((s) => t("df.list.paper", { side: t(`df.${s}`), title: papers[s].doc.title, when: when(papers[s], two) })),
      "",
      [verdict, kinds].filter(Boolean).join(" · "),
      ...told.sure.map(row),
      ...(told.doubt.length > 0 ? ["", t("df.doubt", { count: told.doubt.length }), ...told.doubt.map(row)] : []),
      ...(told.moved.length > 0 ? ["", t("df.moved", { count: told.moved.length }), ...told.moved.map(row)] : []),
      ...(numbers ? ["", t("df.numbering", { count: told.numbering.length }), numbers] : []),
    ].join("\n");
  };

  const pdf = async (signal: AbortSignal): Promise<string> => {
    const shown = [...told.sure, ...told.doubt];
    const cuts = await cutOut(papers, shown, { signal, onProgress: (value) => setBusy({ value: value * 0.9 }) });
    signal.throwIfAborted();
    const rows = (changes: readonly Change[]): ReportPart["rows"] => changes.map((x) => ({ title: head(x), page: where(x), text: sentenceOf(x), cuts: cuts.get(x.id) }));
    const paper = (s: Side): ReportHead["papers"][Side] => ({ label: t(`df.${s}`), title: papers[s].doc.title, when: when(papers[s], two) });
    const html = reportHtml(
      {
        lang: locale,
        title: t("df.result"),
        papers: { a: paper("a"), b: paper("b") },
        verdict,
        kinds,
        foot: [...(shown.length > REPORT_PICTURES ? [t("df.report.more", { count: REPORT_PICTURES })] : []), t("df.report.foot", { app: t("app.name"), date: i18n.date(new Date(), "medium") })],
      },
      [
        { rows: rows(told.sure) },
        { title: t("df.doubt", { count: told.doubt.length }), note: t("df.doubt.d"), rows: rows(told.doubt) },
        { title: t("df.moved", { count: told.moved.length }), note: t("df.moved.d"), rows: rows(told.moved) },
        { title: t("df.numbering", { count: told.numbering.length }), note: t("df.numbering.d"), rows: [], text: numbers },
      ],
    );
    const made = await htmlToPdf(html);
    signal.throwIfAborted();
    return made.uri;
  };

  /** The sheet has to be gone before the system's own window opens. */
  const run = (use: (uri: string) => Promise<unknown>, send: boolean) => {
    setVisible(false);
    const stop = (stopper.current = new AbortController());
    setTimeout(() => {
      void (async () => {
        try {
          if (send && !(await maySend(t, docs))) return;
          setBusy({ value: 0 });
          const uri = await pdf(stop.signal);
          setBusy(null);
          await use(uri);
        } catch (e) {
          if (!stop.signal.aborted) toastError(t, e);
        } finally {
          setBusy(null);
        }
      })();
    }, 320);
  };

  return {
    open: () => setVisible(true),
    ui: (
      <>
        <Sheet visible={visible} onClose={() => setVisible(false)} title={t("df.share")} closeLabel={t("common.close")}>
          <MenuList
            items={[
              { icon: "share", label: t("df.share.pdf"), onPress: () => run((uri) => shareFiles([{ uri, name: `${name}.pdf`, mime: MIME.pdf }]), true) },
              {
                icon: "folderAdd",
                label: t("df.share.keep"),
                onPress: () =>
                  run(async (uri) => {
                    const kept = await keepPdf(app, uri, { title: name, type: "other", folder: { of: papers.b.doc }, sensitive: docs.some((d) => d.sensitivity === "sensitive") });
                    toast(t("df.kept"), { tone: "success", action: { label: t("common.open"), onPress: () => router.push(`/document/${kept.id}` as never) } });
                  }, false),
              },
              {
                icon: "copy",
                label: t("df.share.copy"),
                onPress: () => {
                  setVisible(false);
                  void copyWords(list(), t("df.copied"));
                },
              },
            ]}
          />
        </Sheet>
        <BusyOverlay visible={busy !== null} art="compare" title={t("df.making")} value={busy?.value ?? null} cancelLabel={t("common.cancel")} onCancel={() => stopper.current?.abort()} />
      </>
    ),
  };
}
