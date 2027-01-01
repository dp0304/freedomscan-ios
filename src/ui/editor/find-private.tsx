/**
 * Finds numbers of documents, cards and accounts, birth dates, addresses, phone numbers and names on
 * all pages and puts the chosen ones under a block in one step. Nothing leaves the phone, and nothing
 * is covered unseen.
 */
import { defaultLayer } from "@freedomscan/studio/create";
import type { Layer, ShapeLayer } from "@freedomscan/studio/types";
import type { Box, Field } from "@freedomscan/schema";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { putLayer, type PageDraft } from "../../lib/editor.ts";
import { findPrivate, mayHide, type PrivateGroup, type PrivateKind, type ReadPage } from "../../lib/words/private.ts";
import { corePage } from "../../native/organize.ts";
import { useApp } from "../../state/app.tsx";
import { DarkChip } from "../dark.tsx";
import { toastError } from "../errors.ts";
import { ActivityIndicator } from "../ground.tsx";
import type { IconName } from "../icons.tsx";
import { Banner, Button, EmptyState, ListGroup, Sheet, ToggleRow, Txt } from "../kit.tsx";
import { useTheme } from "../theme.ts";
import { toast } from "../toast.tsx";
import type { Editor } from "./use-editor.ts";

const ICON: Record<PrivateKind, IconName> = {
  tw_national_id: "idCard",
  cn_resident_id: "idCard",
  us_ssn: "idCard",
  passport_number: "passport",
  id_number: "idCard",
  mrz: "passport",
  credit_card: "card",
  bank_account: "bank",
  iban: "bank",
  birth_date: "calendar",
  address: "location",
  phone: "phone",
  email: "mail",
  name: "user",
};
/** Names are often what a paper is about: only when they are asked for. */
const ASK_FIRST: readonly PrivateKind[] = ["name"];
/** The others are named by the question before something goes to an AI service, with the same words. */
const OWN_LABEL = ["id_number", "mrz", "birth_date", "address", "name"] as const;
const labelOf = (kind: PrivateKind) => {
  const own = OWN_LABEL.find((k) => k === kind);
  return own ? (`ed.p.${own}` as const) : (`aix.pii.${kind as Exclude<PrivateKind, (typeof OWN_LABEL)[number]>}` as const);
};
/** Enough to know what it is. */
const short = (text: string) => (text.length > 30 ? `${text.slice(0, 28)}…` : text);

type Style = Pick<ShapeLayer, "shape" | "fill" | "strokeWidth">;

export function FindPrivate({ ed, fields, style }: { ed: Editor; fields: readonly Pick<Field, "key" | "value">[]; /** How the panel covers things. */ style: Style }) {
  const { t, region } = useApp();
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<ReadPage[] | null>(null);
  const [at, setAt] = useState(0);
  const [turned, setTurned] = useState<ReadonlySet<PrivateKind>>(new Set());

  useEffect(() => {
    if (!open) return;
    let live = true;
    setRead(null);
    setTurned(new Set());
    void (async () => {
      const pages: ReadPage[] = [];
      for (const [i, key] of ed.keys.entries()) {
        setAt(i + 1);
        const ocr = await ed.textOf(key);
        if (!live) return;
        pages.push({ key, ocr, core: corePage(ocr, i + 1) });
      }
      setRead(pages);
    })().catch((e: unknown) => {
      if (!live) return;
      setOpen(false);
      toastError(t, e);
    });
    return () => {
      live = false;
    };
  }, [open]);

  const groups = useMemo(() => (read ? findPrivate(read, fields, { region }) : []), [read]);
  const careful = useMemo(() => read !== null && mayHide(read), [read]);
  const wanted = (g: PrivateGroup) => ASK_FIRST.includes(g.kind) === turned.has(g.kind);
  const spots = groups.filter(wanted).flatMap((g) => g.spots);
  const cover = () => {
    setOpen(false);
    ed.select(null);
    ed.change(
      (p) =>
        spots
          .filter((s) => s.page === p.key)
          .flatMap((s) => s.boxes)
          .reduce((q, box) => (isCovered(q, box) ? q : putLayer(q, blockOver(q, box, style))), p),
      { all: true },
    );
    toast(t("ed.p.done", { count: spots.length }), { tone: "success" });
  };
  return (
    <>
      <DarkChip icon="search" label={t("ed.p.find")} onPress={() => setOpen(true)} />
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={t("ed.p.title")}
        closeLabel={t("common.close")}
        footer={groups.length > 0 ? <Button title={t("ed.p.cover", { count: spots.length })} icon="redact" disabled={spots.length === 0} onPress={cover} /> : undefined}
      >
        {!read ? (
          <View style={{ alignItems: "center", gap: 12, paddingVertical: 36 }}>
            <ActivityIndicator color={c.primary} />
            <Txt v="subhead" color={c.textSecondary} tabular>
              {t("ed.p.reading", { n: at, total: ed.total })}
            </Txt>
          </View>
        ) : groups.length === 0 ? (
          <EmptyState icon="shield" title={t("ed.p.none")} body={t(careful ? "ed.p.careful" : "ed.p.none.d")} />
        ) : (
          <View style={{ gap: 12, paddingBottom: 4 }}>
            {careful ? <Banner kind="warning" text={t("ed.p.careful")} /> : null}
            <ListGroup>
              {groups.map((g) => (
                <ToggleRow
                  key={g.kind}
                  icon={ICON[g.kind]}
                  title={t(labelOf(g.kind), { count: g.spots.length })}
                  desc={g.texts.slice(0, 4).map(short).join(t("ed.p.join")) + (g.texts.length > 4 ? "…" : "")}
                  value={wanted(g)}
                  onChange={() =>
                    setTurned((s) => {
                      const next = new Set(s);
                      if (!next.delete(g.kind)) next.add(g.kind);
                      return next;
                    })
                  }
                />
              ))}
            </ListGroup>
            <Txt v="footnote" color={c.textSecondary} style={{ paddingHorizontal: 4 }}>
              {t("ed.p.note")}
            </Txt>
          </View>
        )}
      </Sheet>
    </>
  );
}

const highOf = (p: PageDraft): number => (1000 * p.image.height) / Math.max(1, p.image.width);

/** A block over a piece of text, a little larger: no edge of a letter looks out. */
function blockOver(p: PageDraft, [x0, y0, x1, y1]: Box, style: Style): Layer {
  const high = highOf(p);
  const h = (y1 - y0) * high;
  return defaultLayer(style.shape, { ...style, stroke: null, cx: ((x0 + x1) / 2) * 1000, cy: ((y0 + y1) / 2) * high, w: (x1 - x0) * 1000 + 0.3 * h, h: h * 1.16 } as Partial<ShapeLayer>);
}

/** There is a block over it already. */
const isCovered = (p: PageDraft, [x0, y0, x1, y1]: Box): boolean => {
  const high = highOf(p);
  const cx = ((x0 + x1) / 2) * 1000;
  const cy = ((y0 + y1) / 2) * high;
  return p.layers.some((l) => l.kind === "shape" && (l.shape === "redact" || l.shape === "mosaic") && Math.abs(l.cx - cx) <= l.w / 2 - 0.3 * (x1 - x0) * 1000 && Math.abs(l.cy - cy) <= l.h / 2);
};
