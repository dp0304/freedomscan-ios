/**
 * Filing rules on the phone (§8.8.5), without React Native: the file they are kept in, what they mean for the papers that
 * are there already, and how the set stays the same with an account on a server. What a rule fits is decided in
 * `@freedomscan/core` (filing.ts), the same way as on the server and in the browser.
 */
import {
  evaluateRules,
  exampleRules as examples,
  handAfter as withHand,
  isUsualPlace as isUsual,
  noHabits,
  noteOf as note,
  parseHabits,
  proposalAfter as nextProposal,
  ruleMatches,
  rulesInOrder,
  withNewRule,
  type FilingHabits,
  type MoveNote,
  type ProposedRule,
  type RuleSubject,
} from "@freedomscan/core";
import type { FilingRule } from "@freedomscan/schema";
import { CARD_TYPES } from "./smart.ts";
import { isInFolder, type FolderRecord, type ListedDocument } from "./library/types.ts";
import { parentPath, systemPaths } from "./library/files.ts";
import { sameName } from "./library/folder-path.ts";

export { askedNow, ruledAfter, turnedDown, withMoves } from "@freedomscan/core";

/** In the library, not in the phone's settings: the rules belong to the documents and go where those go. */
export const RULES_FILE = `${systemPaths.settings}/rules.json`;

export interface KeptRule {
  rule: FilingRule;
  /** Where it files, by path: folder ids are new whenever the index is made again from the PDFs. Null: it only adds tags. */
  folder: string | null;
  /** The folder was deleted: the rule waits for another one. */
  lost?: true;
  /** How many papers it has filed on this phone. */
  filed: number;
}

/** With what the app remembers of moves by hand; there, too, a folder goes by its path. */
export interface RulesFile extends FilingHabits {
  v: 1;
  rules: KeptRule[];
  /** The set as the phone and the place it is synced with last agreed on it, folders by path. `etag`: of the file at a place that only keeps files. */
  server?: { target: string; rules: FilingRule[]; etag?: string };
}

export const noRules = (): RulesFile => ({ v: 1, rules: [], ...noHabits() });

const isRule = (r: unknown): r is FilingRule => {
  const x = r as Partial<FilingRule> | null;
  return typeof x?.id === "string" && Array.isArray(x.conditions) && x.conditions.length > 0 && typeof x.action === "object" && x.action !== null && (x.match === "all" || x.match === "any") && typeof x.enabled === "boolean" && Number.isInteger(x.order);
};

/** What stands in the file; what is damaged in it is left out. */
export function parseRules(text: string | null): RulesFile {
  let raw: Partial<RulesFile> | null;
  try {
    raw = text ? (JSON.parse(text) as Partial<RulesFile>) : null;
  } catch {
    return noRules();
  }
  if (!raw || typeof raw !== "object") return noRules();
  const out: RulesFile = { ...noRules(), ...parseHabits(raw) };
  for (const k of Array.isArray(raw.rules) ? raw.rules : []) {
    if (!isRule(k?.rule)) continue;
    out.rules.push({ rule: k.rule, folder: typeof k.folder === "string" ? k.folder : null, filed: Number.isFinite(k.filed) ? k.filed : 0, ...(k.lost ? { lost: true as const } : {}) });
  }
  if (raw.server && typeof raw.server.target === "string" && Array.isArray(raw.server.rules)) out.server = { target: raw.server.target, rules: raw.server.rules.filter(isRule), ...(typeof raw.server.etag === "string" ? { etag: raw.server.etag } : {}) };
  return out;
}

// ---------------------------------------------------------------------------------------------
// Rules and folders
// ---------------------------------------------------------------------------------------------

/** It does something besides putting papers into a folder. The same question as on the server and in the browser. */
const doesMore = ({ addTags, rename, setSensitivity }: FilingRule["action"]): boolean => Boolean(addTags?.length || rename || setSensitivity);

/**
 * The rules with the folders as they are now: one that was renamed or moved is known by its id, one whose index was made
 * again by its path. A deleted one leaves a rule that only adds its tags, or one that waits until it gets another folder:
 * papers never go somewhere nobody chose.
 */
export function settleRules(kept: readonly KeptRule[], folders: readonly FolderRecord[]): readonly KeptRule[] {
  // There is always an inbox: no folders at all is an index that cannot be read.
  if (folders.length === 0) return kept;
  const next = kept.map((k) => {
    // Nowhere to file and nothing else to do: its folder was deleted before this phone saw it.
    if (k.folder === null && !k.lost && !doesMore(k.rule.action)) return { ...k, lost: true as const, rule: { ...k.rule, enabled: false } };
    if (k.folder === null || k.lost) return k;
    const id = k.rule.action.moveToFolderId;
    const at = folders.find((f) => f.id === id) ?? folders.find((f) => sameName(f.path, k.folder ?? ""));
    if (at) return at.id === id && at.path === k.folder ? k : { ...k, folder: at.path, rule: { ...k.rule, action: { ...k.rule.action, moveToFolderId: at.id } } };
    // Made in the browser, for a folder this phone has not seen yet: it is made when the first paper goes there.
    if (id === undefined) return k;
    const { moveToFolderId: _gone, ...action } = k.rule.action;
    return { ...k, lost: true as const, rule: { ...k.rule, action, enabled: k.rule.enabled && doesMore(action) } };
  });
  return next.every((k, i) => k === kept[i]) ? kept : next;
}

/** The rules as core wants them. Folders by path: that is what lists and proposals here know. */
const byPath = (kept: readonly KeptRule[]): FilingRule[] => kept.map(({ rule, folder }) => (folder === null ? rule : { ...rule, action: { ...rule.action, moveToFolderId: folder } }));

export const inOrder = (kept: readonly KeptRule[]): KeptRule[] => {
  const at = new Map(rulesInOrder(kept.map((k) => k.rule)).map((r, i) => [r.id, i]));
  return [...kept].sort((a, b) => at.get(a.rule.id)! - at.get(b.rule.id)!);
};

const numbered = (kept: readonly KeptRule[]): KeptRule[] => kept.map((k, order) => (k.rule.order === order ? k : { ...k, rule: { ...k.rule, order } }));

/** With a new rule at its place, or a changed one where it was. */
export function putRule(kept: readonly KeptRule[], next: KeptRule): KeptRule[] {
  const old = kept.find((k) => k.rule.id === next.rule.id);
  if (old) return kept.map((k) => (k === old ? { ...next, filed: old.filed, rule: { ...next.rule, order: old.rule.order } } : k));
  const order = withNewRule(kept.map((k) => k.rule), next.rule).map((r) => r.id);
  return numbered([...kept, next].sort((a, b) => order.indexOf(a.rule.id) - order.indexOf(b.rule.id)));
}

export const orderRules = (kept: readonly KeptRule[], ids: readonly string[]): KeptRule[] => {
  const at = (k: KeptRule) => (ids.includes(k.rule.id) ? ids.indexOf(k.rule.id) : ids.length);
  return numbered(inOrder(kept).sort((a, b) => at(a) - at(b)));
};

// ---------------------------------------------------------------------------------------------
// Papers
// ---------------------------------------------------------------------------------------------

export const subjectOf = (doc: Pick<ListedDocument, "type" | "title" | "tags" | "folderId" | "meta"> & { text?: string }, text = doc.text ?? ""): RuleSubject => ({ type: doc.type, title: doc.title, folderId: doc.folderId, text, fields: doc.meta.fields, tags: doc.tags });

/** Behind the lock of the ID wallet: neither named nor counted anywhere in here. */
export const isLocked = (doc: Pick<ListedDocument, "type" | "folderPath">, ids: FolderRecord | null): boolean => CARD_TYPES.includes(doc.type) || (ids !== null && isInFolder(doc.folderPath, ids.path, true));

/** It lies where the app puts papers of its kind by itself, or still in the inbox. */
export function isUsualPlace(doc: Pick<ListedDocument, "type" | "folderPath">, folders: readonly FolderRecord[]): boolean {
  const own = folders.find((f) => f.path === doc.folderPath);
  return isUsual(doc.type, own, own ? folders.find((f) => f.id === own.parentId) : undefined);
}

/** What the file remembers about how papers came to where they are. */
export type Placed = Pick<RulesFile, "hand" | "ruled">;

/** Somebody put it there: what is chosen by hand is not moved again by anything. */
function isByHand(doc: ListedDocument, folders: readonly FolderRecord[], kept: readonly KeptRule[], { hand, ruled }: Placed): boolean {
  if (hand.includes(doc.id)) return true;
  // (Also when that rule files somewhere else by now.)
  if (ruled[doc.id] === doc.folderPath || isUsualPlace(doc, folders)) return false;
  return !kept.some((k) => k.folder === doc.folderPath && evaluateRules(subjectOf(doc), [{ ...k.rule, enabled: true }]));
}

export interface Trial {
  doc: ListedDocument;
  /** Null: it stays where it is and only gets the tags. */
  to: string | null;
  tags: string[];
  /** Chosen by hand: not ticked unless somebody does. */
  hand: boolean;
}

/** What a rule would do with the papers that are there. Those that an earlier rule takes are not its own. */
export function tryRule(tried: KeptRule, all: readonly KeptRule[], docs: readonly (ListedDocument & { text?: string })[], folders: readonly FolderRecord[], placed: Placed): Trial[] {
  // At its place in the list, or at the one a new rule gets.
  const rules = putRule(all.filter((k) => k.rule.enabled || k.rule.id === tried.rule.id), { ...tried, rule: { ...tried.rule, enabled: true } }).map((k) => k.rule);
  const out: Trial[] = [];
  for (const doc of docs) {
    if (evaluateRules(subjectOf(doc), rules)?.id !== tried.rule.id) continue;
    const to = tried.folder !== null && !tried.lost && !sameName(tried.folder, doc.folderPath) ? tried.folder : null;
    const tags = (tried.rule.action.addTags ?? []).filter((x) => !doc.tags.includes(x));
    if (to !== null || tags.length > 0) out.push({ doc, to, tags, hand: to !== null && isByHand(doc, folders, all, placed) });
  }
  return out;
}

export interface Fit {
  fits: number;
  /** How many of them it would still move, without those chosen by hand. */
  open: number;
  /** None is left for it: so many fit, but a rule above takes them first. */
  above?: number;
}

/** Per rule that is switched on: how many papers it is the first to fit. */
export function fitsOf(kept: readonly KeptRule[], docs: readonly (ListedDocument & { text?: string })[], folders: readonly FolderRecord[], placed: Placed): Map<string, Fit> {
  const on = inOrder(kept).filter((k) => k.rule.enabled);
  const out = new Map<string, Fit>(on.map((k) => [k.rule.id, { fits: 0, open: 0 }]));
  const subjects = docs.map((d) => subjectOf(d));
  for (const [i, doc] of docs.entries()) {
    const subject = subjects[i]!;
    const k = on.find((x) => ruleMatches(subject, x.rule));
    if (!k) continue;
    const n = out.get(k.rule.id)!;
    n.fits++;
    const moves = k.folder !== null && !k.lost && !sameName(k.folder, doc.folderPath);
    if (moves ? !isByHand(doc, folders, kept, placed) : (k.rule.action.addTags ?? []).some((x) => !doc.tags.includes(x))) n.open++;
  }
  for (const [i, k] of on.entries()) {
    const n = out.get(k.rule.id)!;
    const above = i > 0 && n.fits === 0 ? subjects.filter((s) => ruleMatches(s, k.rule)).length : 0;
    if (above > 0) n.above = above;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Proposals
// ---------------------------------------------------------------------------------------------

export interface Proposal {
  key: string;
  rule: FilingRule;
  /** Path of the folder it files into. */
  folder: string;
  /** That folder is not there yet: made when the rule is taken. */
  fresh?: true;
  /** How many papers speak for it. */
  papers: number;
}

/** Folders go by path here, so the path stands in the action of the rule. */
const asProposal = ({ key, rule, papers, fresh }: ProposedRule): Proposal => ({ key, rule, folder: rule.action.moveToFolderId ?? "", papers, ...(fresh ? { fresh: true as const } : {}) });

export const noteOf = (doc: Pick<ListedDocument, "id" | "type" | "meta">, to: string, at: string): MoveNote => note({ id: doc.id, type: doc.type, fields: doc.meta.fields }, to, at);

/** What to ask after a move into the folder `to`; null: nothing. */
export function proposalAfter(file: RulesFile, to: Pick<FolderRecord, "path">, folders: readonly FolderRecord[]): Proposal | null {
  const next = nextProposal(file, byPath(file.rules), (type) => isUsualPlace({ type, folderPath: to.path }, folders));
  return next && asProposal(next);
}

/** Which papers were placed by hand where the app would put them, after these moves. */
export const handAfter = (hand: readonly string[], docs: readonly ListedDocument[], to: FolderRecord, folders: readonly FolderRecord[]): string[] =>
  withHand(hand, docs.map((d) => ({ id: d.id, usual: isUsualPlace({ type: d.type, folderPath: to.path }, folders) })));

/** Two or three rules made from what is there, for somebody who has none yet. */
export function exampleRules(docs: readonly ListedDocument[], folders: readonly FolderRecord[], kept: readonly KeptRule[], no: readonly string[]): Proposal[] {
  const papers = docs.map((d) => ({ id: d.id, type: d.type, title: d.title, fields: d.meta.fields, tags: d.tags, capturedAt: d.capturedAt, folder: d.folderPath }));
  const places = folders.map((f) => ({ key: f.path, name: f.name, parent: parentPath(f.path) || null, systemKey: f.systemKey }));
  return examples(papers, places, { existing: byPath(kept), declined: no }).map(asProposal);
}

// ---------------------------------------------------------------------------------------------
// The same rules on a server (§8.9)
// ---------------------------------------------------------------------------------------------

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** What a rule says, without where it stands. In one order of keys: the server answers in its own. */
const saying = (r: FilingRule) => ({ match: r.match, conditions: r.conditions.map((c) => [c.field, c.op, c.value ?? null]) });
const doing = (r: FilingRule) => [r.action.moveToFolderId ?? null, r.action.addTags ?? [], r.action.rename ?? null, r.action.setSensitivity ?? null];
export const sameRule = (a: FilingRule, b: FilingRule): boolean => same([saying(a), doing(a), a.enabled, a.order, a.name], [saying(b), doing(b), b.enabled, b.order, b.name]);
export const sameRules = (a: readonly FilingRule[], b: readonly FilingRule[]): boolean => a.length === b.length && a.every((r) => b.some((x) => x.id === r.id && sameRule(x, r)));

/**
 * Two sets that were the same once (`base`), rule by rule: what one side changed or deleted since then counts, and of two
 * changes to the same thing the one made here, where somebody is looking. Folders by path in all three.
 */
export function mergeRules(base: readonly FilingRule[], mine: readonly FilingRule[], theirs: readonly FilingRule[]): FilingRule[] {
  const find = (list: readonly FilingRule[], id: string) => list.find((r) => r.id === id);
  const out: FilingRule[] = [];
  for (const id of new Set([...theirs, ...mine].map((r) => r.id))) {
    const [b, m, t] = [find(base, id), find(mine, id), find(theirs, id)];
    if (m && t) {
      const pick = <T>(of: (r: FilingRule) => T): FilingRule => (b && same(of(m), of(b)) ? t : m);
      const said = pick(saying);
      out.push({ id, name: pick((r) => r.name).name, order: pick((r) => r.order).order, enabled: pick((r) => r.enabled).enabled, match: said.match, conditions: said.conditions, action: pick(doing).action });
      continue;
    }
    const [one, other] = m ? [m, mine] : [t!, theirs];
    // Not there any more on the other side: deleted, unless it was changed here since. New ones are kept.
    if (b && sameRule(b, one)) continue;
    // The same thing said twice, before the two knew of each other.
    if (!b && other === mine && theirs.some((r) => same(saying(r), saying(one)) && same(doing(r), doing(one)))) continue;
    out.push(one);
  }
  return rulesInOrder(out).map((r, order) => ({ ...r, order }));
}

export interface ServerFolder {
  id: string;
  path: string;
}

/**
 * The set of the server with paths for folders, spelled as `here`; `foreign`: rules about folders of others, which only the
 * server can apply. One that is `kept` here had its folder in reach once: that was deleted, or somebody has left the family
 * it belongs to, and the rule waits for another one.
 */
export function fromServer(rules: readonly FilingRule[], folders: readonly ServerFolder[], here: readonly Pick<FolderRecord, "path">[], kept: readonly KeptRule[]): { rules: FilingRule[]; foreign: FilingRule[] } {
  const out: { rules: FilingRule[]; foreign: FilingRule[] } = { rules: [], foreign: [] };
  for (const r of rules) {
    const { moveToFolderId: id, ...action } = r.action;
    const f = id === undefined ? undefined : folders.find((x) => x.id === id);
    if (id === undefined) out.rules.push(r);
    else if (f) out.rules.push({ ...r, action: { ...action, moveToFolderId: here.find((x) => sameName(x.path, f.path))?.path ?? f.path } });
    else if (kept.some((k) => k.rule.id === r.id)) out.rules.push({ ...r, action, enabled: r.enabled && doesMore(action) });
    else out.foreign.push(r);
  }
  return out;
}

/** The phone's set for the comparison. A rule that lost its folder goes along without one: the server and the browser keep it like that, too. */
export const toShare = (kept: readonly KeptRule[]): FilingRule[] => byPath(kept.map((k) => (k.lost ? { ...k, folder: null } : k)));

/** The set as a file for a place that only keeps files: written like the one here, without what is about this phone. */
export const sharedFile = (shared: readonly FilingRule[]): string =>
  JSON.stringify({ v: 1, rules: shared.map(({ action: { moveToFolderId: folder, ...action }, ...rule }) => ({ rule: { ...rule, action }, folder: folder ?? null, filed: 0 })) });

/** What such a file says, folders spelled as `here`. Null: it can't be read, and that means nothing for the rules. */
export function fromSharedFile(text: string, here: readonly Pick<FolderRecord, "path">[]): FilingRule[] | null {
  try {
    if (!Array.isArray((JSON.parse(text) as Partial<RulesFile> | null)?.rules)) return null;
  } catch {
    return null;
  }
  const spelled = (path: string) => here.find((f) => sameName(f.path, path))?.path ?? path;
  return toShare(parseRules(text).rules).map((r) => (r.action.moveToFolderId === undefined ? r : { ...r, action: { ...r.action, moveToFolderId: spelled(r.action.moveToFolderId) } }));
}

/** What came out of the comparison as rules of this phone: what it knows about them itself stays. */
export function fromShared(shared: readonly FilingRule[], kept: readonly KeptRule[], folders: readonly FolderRecord[]): KeptRule[] {
  const next = shared.map((r): KeptRule => {
    const { moveToFolderId: folder, ...action } = r.action;
    const old = kept.find((k) => k.rule.id === r.id);
    const at = folder === undefined ? undefined : folders.find((f) => sameName(f.path, folder));
    // Without a folder and with nothing else to do: the folder was deleted, here or elsewhere.
    const lost = folder === undefined && (old?.lost || !doesMore(action));
    return { rule: { ...r, action: at ? { ...action, moveToFolderId: at.id } : action }, folder: at?.path ?? folder ?? null, filed: old?.filed ?? 0, ...(lost ? { lost: true as const } : {}) };
  });
  return numbered(next);
}
