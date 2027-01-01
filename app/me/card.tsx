/**
 * One data card (§8.14): a new one from the papers in the library or typed, every value confirmed before it is
 * kept, or what is on a card already, with the paper each value came from.
 */
import { type CardKey, CARD_SOURCES, cardOffers, isSensitiveKey, type OcrPage } from "@freedomscan/core";
import { CONFIDENCE, type ProfileCard } from "@freedomscan/schema";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { CARD_GROUPS, CARD_KEYS, type Draft, draftsOf, FIRST_KEYS, needsConsent, newCard, personsOf, type Relation, RELATIONS, textOf, valueOf, withValues } from "@freedomscan/core/cards";
import { newId } from "../../src/lib/ids.ts";
import type { ListedDocument } from "../../src/lib/library/types.ts";
import { deleteCard, saveCard, typedOnForm, useCards } from "../../src/native/card-store.ts";
import { docs } from "../../src/native/docs.ts";
import { corePage } from "../../src/native/organize.ts";
import { useApp } from "../../src/state/app.tsx";
import { useLibraryQuery } from "../../src/state/hooks.ts";
import { ask } from "../../src/ui/ask.tsx";
import { toastError } from "../../src/ui/errors.ts";
import { cardKeyName } from "../../src/ui/forms/card-words.ts";
import { ValuePanel, ValueRow } from "../../src/ui/forms/value-row.tsx";
import { ValueSheet } from "../../src/ui/forms/value-sheet.tsx";
import { Canvas } from "../../src/ui/ground.tsx";
import { BottomBar, Button, Chip, ChipRow, Sheet, TextLink, Txt } from "../../src/ui/kit.tsx";
import { SectionTitle } from "../../src/ui/art.tsx";
import { BarScreen, goBack } from "../../src/ui/nav-bar.tsx";
import { openCamera } from "../../src/ui/navigate.ts";
import { SettingRow, SettingsPanel } from "../../src/ui/setting-row.tsx";
import { useTheme } from "../../src/ui/theme.ts";
import { toast } from "../../src/ui/toast.tsx";

export default function CardScreen() {
  const { id, from, add } = useLocalSearchParams<{ id?: string; from?: string; add?: string }>();
  const cards = useCards();
  const card = id ? cards.find((x) => x.id === id) : undefined;
  // Deleted while it is still sliding away.
  if (id && !card) return <BarScreen bar={{ title: "" }}>{null}</BarScreen>;
  return card && !add ? <OneCard card={card} /> : <Confirm card={card ?? null} cards={cards} from={from} />;
}

function Who({ value, onChange }: { value: Relation; onChange: (r: Relation) => void }) {
  const { t } = useApp();
  return (
    <ChipRow scroll>
      {RELATIONS.map((r) => (
        <Chip key={r} label={t(`dc.r.${r}`)} selected={value === r} onPress={() => onChange(r)} />
      ))}
    </ChipRow>
  );
}

/** Values to look at before they are kept. */
function Confirm({ card, cards, from }: { card: ProfileCard | null; cards: readonly ProfileCard[]; from: string | undefined }) {
  const { t, i18n, library, region } = useApp();
  const { c } = useTheme();
  // Copies and scans that could not be read have nothing for a card.
  const papers = useLibraryQuery(async () => (library ? (await library.repo.listDocuments()).filter((d) => cardOffers({ type: d.type, fields: d.meta.fields }).length > 0) : null), [library], null as ListedDocument[] | null);
  const persons = useMemo(() => personsOf(papers ?? []), [papers]);
  const [relation, setRelation] = useState<Relation>(() => card?.relation ?? RELATIONS.find((r) => r !== "other" && !cards.some((x) => x.relation === r)) ?? "other");
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [texts, setTexts] = useState<Readonly<Record<string, OcrPage[]>>>({});
  /** Typed into the form this was opened from: it stands first. */
  const [handed] = useState(() => (from === "form" ? typedOnForm() : {}));
  const [typed, setTyped] = useState<Readonly<Partial<Record<CardKey, string>>>>(handed);
  const [taken, setTaken] = useState<Readonly<Partial<Record<CardKey, boolean>>>>({});
  const [edit, setEdit] = useState<{ key: CardKey; value: string } | null>(null);
  const [reveal, setReveal] = useState(false);
  const [all, setAll] = useState(false);
  const [consent, setConsent] = useState(false);

  // The papers of somebody who has no card yet; with a card, those its values came from.
  const chosen = useMemo(() => {
    if (picked) return picked;
    const usedBy = (x: ProfileCard) => new Set(x.values.flatMap((v) => (v.sourceDocumentId ? [v.sourceDocumentId] : [])));
    const own = card ? usedBy(card) : null;
    const others = new Set(cards.filter((x) => x.id !== card?.id).flatMap((x) => [...usedBy(x)]));
    const person = own ? (persons.find((p) => p.papers.some((d) => own.has(d.id))) ?? persons.find((p) => p.name !== "" && p.name === card?.displayName)) : persons.find((p) => !p.papers.some((d) => others.has(d.id)));
    return new Set(person?.papers.map((d) => d.id) ?? []);
  }, [picked, persons, card, cards]);
  const using = useMemo(() => (papers ?? []).filter((d) => chosen.has(d.id)), [papers, chosen]);

  // The name in Latin letters stands in the machine-readable lines of a passport.
  useEffect(() => {
    let live = true;
    for (const d of using) {
      if (d.type !== "passport" || texts[d.id]) continue;
      void (async () => {
        const state = await docs.state(d.id);
        const pages = await Promise.all(state.pages.slice(0, 4).map(async (p, i) => corePage(await docs.pageText(d.id, p.key).catch(() => null), i + 1)));
        if (live) setTexts((was) => ({ ...was, [d.id]: pages }));
      })().catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [using]);

  const drafts = useMemo(() => {
    const found = draftsOf(using.map((d) => ({ id: d.id, type: d.type, meta: d.meta, capturedAt: d.capturedAt, ...(texts[d.id] ? { pages: texts[d.id]! } : {}) })));
    const list = found.filter((d) => !card || textOf(valueOf(card, d.key)) !== d.value).map((d): Draft => (typed[d.key] !== undefined ? { key: d.key, value: typed[d.key]!, confidence: 1 } : d));
    for (const key of CARD_KEYS) if (typed[key] && !list.some((d) => d.key === key)) list.push({ key, value: typed[key]!, confidence: 1 });
    const late = (d: Draft) => Number(handed[d.key] === undefined);
    return list.filter((d) => d.value !== "").sort((a, b) => late(a) - late(b) || CARD_KEYS.indexOf(a.key) - CARD_KEYS.indexOf(b.key));
  }, [using, texts, typed, card]);
  // What is on the card stays there until somebody ticks something else or types it.
  const isTaken = (d: Draft) => taken[d.key] ?? (d.confidence >= CONFIDENCE.high && (typed[d.key] !== undefined || !(card && valueOf(card, d.key))));
  const keep = drafts.filter(isTaken);
  const base = card ?? newCard(relation, "", "");

  const store = (what: readonly Draft[], agreed: boolean) => {
    setConsent(false);
    const now = new Date().toISOString();
    try {
      const next = withValues({ ...base, id: card?.id ?? newId(), relation, ...(agreed ? { sensitiveConsentAt: now } : {}) }, what, now);
      saveCard(next);
      toast(t("dc.kept"), { tone: "success" });
      if (from === "form" || card) goBack();
      else router.replace({ pathname: "/me/card", params: { id: next.id } } as never);
    } catch (e) {
      toastError(t, e);
    }
  };
  const save = () => (needsConsent(region, base, keep.map((d) => d.key)) ? setConsent(true) : store(keep, false));
  const missing = CARD_KEYS.filter((k) => !drafts.some((d) => d.key === k) && !(card && valueOf(card, k)) && k !== "previousAddresses");
  const offer = all ? missing : missing.filter((k) => FIRST_KEYS.includes(k));
  const note = (d: Draft): string => {
    const paper = d.documentId && papers?.find((p) => p.id === d.documentId);
    return paper ? t("dc.source", { paper: i18n.docType(paper.type), date: i18n.date(d.date ?? paper.capturedAt) }) : t("dc.typed");
  };

  return (
    <Canvas>
      <BarScreen bar={{ title: card ? t(from === "form" ? "ff.news.keep" : "dc.more") : t("dc.new") }}>
        {card ? null : (
          <View>
            <SectionTitle title={t("dc.who")} />
            <Who value={relation} onChange={setRelation} />
          </View>
        )}
        {papers && papers.length > 0 ? (
          <View>
            <SectionTitle title={t("dc.papers")} />
            <ChipRow>
              {persons.flatMap((p) =>
                p.papers.map((d) => (
                  <Chip
                    key={d.id}
                    label={[i18n.docType(d.type), p.name].filter(Boolean).join(" · ")}
                    selected={chosen.has(d.id)}
                    onPress={() => {
                      const next = new Set(chosen);
                      if (!next.delete(d.id)) next.add(d.id);
                      setPicked(next);
                    }}
                  />
                )),
              )}
            </ChipRow>
          </View>
        ) : papers ? (
          <View style={{ gap: 12, alignItems: "flex-start" }}>
            <Txt v="secondary" color={c.textSecondary}>
              {t("dc.papers.none")}
            </Txt>
            <Button kind="secondary" size="sm" icon="scan" title={t("dc.papers.scan")} onPress={() => openCamera("id_card", {})} />
          </View>
        ) : null}
        {drafts.length > 0 ? (
          <View style={{ gap: 8 }}>
            <ValuePanel title={t("dc.confirm")}>
              {drafts.map((d) => (
                <ValueRow
                  key={d.key}
                  name={d.key}
                  value={d.value}
                  note={note(d)}
                  warn={d.confidence < CONFIDENCE.high}
                  reveal={reveal}
                  onReveal={() => setReveal(!reveal)}
                  taken={isTaken(d)}
                  onTake={() => setTaken({ ...taken, [d.key]: !isTaken(d) })}
                  onEdit={() => setEdit({ key: d.key, value: d.value })}
                />
              ))}
            </ValuePanel>
            <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 4 }}>
              {t("dc.confirm.d")}
            </Txt>
          </View>
        ) : card ? (
          <Txt v="secondary" color={c.textSecondary}>
            {t("dc.more.none")}
          </Txt>
        ) : null}
        {papers && offer.length > 0 ? (
          <View>
            <SectionTitle title={t("dc.add")} />
            <ChipRow>
              {offer.map((k) => (
                <Chip key={k} icon="plus" label={t(cardKeyName(k))} onPress={() => setEdit({ key: k, value: "" })} />
              ))}
              {!all && missing.length > offer.length ? <Chip icon="more" label={t("common.more")} onPress={() => setAll(true)} /> : null}
            </ChipRow>
          </View>
        ) : null}
        <Txt v="footnote" color={c.textTertiary} style={{ paddingHorizontal: 4 }}>
          {t("dc.private")}
        </Txt>
      </BarScreen>
      <BottomBar>
        <Button kind="hero" icon="profileCard" title={t("dc.keep")} disabled={keep.length === 0} onPress={save} />
      </BottomBar>
      <ValueSheet
        edit={edit}
        onClose={() => setEdit(null)}
        onSave={(key, value) => {
          setTyped({ ...typed, [key]: value });
          setTaken({ ...taken, [key]: true });
        }}
      />
      <Sheet visible={consent} onClose={() => setConsent(false)} title={t("dc.consent")} closeLabel={t("common.close")} footer={<Button title={t("dc.consent.yes")} onPress={() => store(keep, true)} />}>
        <Txt v="secondary" color={c.textSecondary}>
          {t("dc.consent.d")}
        </Txt>
        {keep.some((d) => !isSensitiveKey(d.key)) ? (
          <View style={{ alignItems: "center", paddingTop: 10 }}>
            <TextLink label={t("dc.consent.no")} onPress={() => store(keep.filter((d) => !isSensitiveKey(d.key)), false)} />
          </View>
        ) : null}
      </Sheet>
    </Canvas>
  );
}

/** What is on a card. Every change is kept at once. */
function OneCard({ card }: { card: ProfileCard }) {
  const { t, i18n, library, region } = useApp();
  const { c } = useTheme();
  const [edit, setEdit] = useState<{ key: CardKey; value: string } | null>(null);
  const [reveal, setReveal] = useState(false);
  const [waiting, setWaiting] = useState<{ key: CardKey; value: string } | null>(null);
  const papers = useLibraryQuery(async () => (library ? (await library.repo.listDocuments()).filter((d) => CARD_SOURCES.includes(d.type)) : []), [library], [] as ListedDocument[]);
  const put = (next: ProfileCard) => {
    try {
      saveCard(next);
    } catch (e) {
      toastError(t, e);
    }
  };
  const now = () => new Date().toISOString();
  const change = (key: CardKey, value: string, agreed = false) => {
    if (value && !agreed && needsConsent(region, card, [key])) return setWaiting({ key, value });
    setWaiting(null);
    put(withValues(agreed ? { ...card, sensitiveConsentAt: now() } : card, [{ key, value }], now()));
  };
  const missing = CARD_KEYS.filter((k) => !valueOf(card, k));
  const remove = () =>
    ask(t("dc.delete.q"), t("dc.delete.d"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.delete"),
        style: "destructive",
        onPress: () => {
          try {
            deleteCard(card.id);
            goBack();
          } catch (e) {
            toastError(t, e);
          }
        },
      },
    ]);
  return (
    <>
      <BarScreen bar={{ title: card.displayName || t(`dc.r.${card.relation}`) }}>
        <Who value={card.relation} onChange={(relation) => put({ ...card, relation, updatedAt: now() })} />
        {CARD_GROUPS.map((g) => (
          <ValuePanel key={g.id} title={t(`dc.g.${g.id}`)}>
            {g.keys.flatMap((k) => {
              const v = valueOf(card, k);
              if (!v) return [];
              const paper = v.sourceDocumentId ? papers.find((p) => p.id === v.sourceDocumentId) : undefined;
              return [
                <ValueRow
                  key={k}
                  name={k}
                  value={textOf(v)}
                  note={paper ? t("dc.source", { paper: i18n.docType(paper.type), date: i18n.date(v.sourceDate ?? paper.capturedAt) }) : undefined}
                  reveal={reveal}
                  onReveal={() => setReveal(!reveal)}
                  onEdit={() => setEdit({ key: k, value: textOf(v) })}
                  {...(paper ? { onSource: () => router.push({ pathname: "/document/[id]", params: { id: paper.id } }) } : {})}
                />,
              ];
            })}
          </ValuePanel>
        ))}
        {missing.length > 0 ? (
          <View>
            <SectionTitle title={t("dc.add")} />
            <ChipRow>
              {missing.map((k) => (
                <Chip key={k} icon="plus" label={t(cardKeyName(k))} onPress={() => setEdit({ key: k, value: "" })} />
              ))}
            </ChipRow>
          </View>
        ) : null}
        <SettingsPanel footer={t("dc.private")}>
          <SettingRow icon="idCard" hue="teal" label={t("dc.more")} onPress={() => router.push({ pathname: "/me/card", params: { id: card.id, add: "1" } } as never)} />
          <SettingRow icon="trash" hue="coral" danger chevron={false} label={t("dc.delete")} onPress={remove} />
        </SettingsPanel>
      </BarScreen>
      <ValueSheet edit={edit} onClose={() => setEdit(null)} onSave={(key, value) => change(key, value)} />
      <Sheet visible={waiting !== null} onClose={() => setWaiting(null)} title={t("dc.consent")} closeLabel={t("common.close")} footer={<Button title={t("dc.consent.yes")} onPress={() => waiting && change(waiting.key, waiting.value, true)} />}>
        <Txt v="secondary" color={c.textSecondary}>
          {t("dc.consent.d")}
        </Txt>
      </Sheet>
    </>
  );
}
