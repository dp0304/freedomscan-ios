/**
 * Filing rules (§8.8.5): kept in the library beside the documents, applied when a new paper was read (`organize.ts`),
 * proposed after moves by hand. What they mean is worked out in `lib/rules.ts`; the same set on a server of one's own is
 * the business of `rules-server.ts`.
 */
import { evaluateRules, ruleAsks, ruleLike, ruleMatches } from "@freedomscan/core";
import type { FilingRule } from "@freedomscan/schema";
import { libraryPaths, utf8Decode, utf8Encode, type StorageProvider } from "@freedomscan/sync";
import { useSyncExternalStore } from "react";
import { newId } from "../lib/ids.ts";
import { moveDocument, renameDocument, updateDocumentMeta, type DocumentDeps } from "../lib/library/documents.ts";
import { joinPath } from "../lib/library/files.ts";
import { ensureFolderPath } from "../lib/library/folder-path.ts";
import type { DocumentRecord, FolderRecord, ListedDocument } from "../lib/library/types.ts";
import {
  askedNow,
  fitsOf,
  fromServer,
  fromShared,
  fromSharedFile,
  handAfter,
  inOrder,
  isLocked,
  isUsualPlace,
  mergeRules,
  noRules,
  noteOf,
  orderRules,
  parseRules,
  proposalAfter,
  putRule,
  ruledAfter,
  RULES_FILE,
  sameRules,
  settleRules,
  sharedFile,
  subjectOf,
  toShare,
  tryRule,
  turnedDown,
  withMoves,
  type Fit,
  type KeptRule,
  type Proposal,
  type RulesFile,
  type ServerFolder,
  type Trial,
} from "../lib/rules.ts";
import { serverCall, type ServerFetch } from "../lib/server/client.ts";
import type { AppContextValue } from "../state/app.tsx";

type App = Pick<AppContextValue, "library" | "deps"> & { settings: Pick<AppContextValue["settings"], "walletLock"> };

/** Where the same rules are kept on a server. */
export interface RulesServer {
  target: string;
  baseUrl: string;
  token: string;
  fetch: ServerFetch;
}

/** More papers than any phone has. */
const MANY = 20_000;

/** What a rule does with one paper. */
export interface Ruling {
  id: string;
  /** Null: only tags. */
  folder: FolderRecord | null;
  tags: string[];
  /** It asks for the kind of paper, which may have been guessed wrong. */
  byKind: boolean;
}

class Rules {
  private app: App | null = null;
  private file: RulesFile = noRules();
  /** What is on the disk is known; until then nothing is written over it. */
  private known: Promise<boolean> | null = null;
  private last: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  private list: readonly KeptRule[] = [];

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  /** In the order they are asked. */
  get = (): readonly KeptRule[] => this.list;

  /** Told when somebody changed a rule here. */
  onEdit: () => void = () => undefined;

  /** Called by the root layout for the open library. */
  bind(app: App): void {
    const other = app.library !== this.app?.library;
    this.app = app;
    if (!other) return;
    this.file = noRules();
    this.known = null;
    this.tell();
    void this.fresh();
  }

  private tell(): void {
    this.list = inOrder(this.file.rules);
    for (const fn of this.listeners) fn();
  }

  private load(): Promise<boolean> {
    const files = this.app?.library?.files;
    if (!files) return Promise.resolve(false);
    return (this.known ??= (async () => {
      try {
        const file = parseRules((await files.exists(RULES_FILE)) ? await files.readText(RULES_FILE) : null);
        if (files !== this.app?.library?.files) return false;
        this.file = file;
        this.tell();
        return true;
      } catch {
        // It is there and can't be read now: nothing is written over it, and the next question tries again.
        this.known = null;
        return false;
      }
    })());
  }

  /** One change after the other. Throws when it could not be kept: a rule that is gone tomorrow must not look like one that was saved. */
  private change(fn: (file: RulesFile) => RulesFile | Promise<RulesFile>): Promise<RulesFile> {
    const run = this.last.then(async () => {
      if (!(await this.load())) throw new Error("The filing rules can't be read");
      const files = this.app?.library?.files;
      const next = await fn(this.file);
      if (!files || files !== this.app?.library?.files || next === this.file) return this.file;
      await files.write(RULES_FILE, JSON.stringify(next));
      this.file = next;
      this.tell();
      return next;
    });
    this.last = run.catch(() => undefined);
    return run;
  }

  /** The rules with the folders as they are now. */
  async fresh(): Promise<readonly KeptRule[]> {
    const library = this.app?.library;
    if (!library) return [];
    await this.change(async (file) => {
      if (file.rules.length === 0) return file;
      const rules = await Promise.all(
        settleRules(file.rules, await library.repo.listFolders()).map(async (k, i) => {
          const was = file.rules[i]!;
          // Made again from the PDFs, the index knows no empty folder: on the disk it is there, and so it is not lost.
          return k.lost && !was.lost && was.folder !== null && (await library.files.exists(was.folder)) ? { ...was, rule: { ...was.rule, action: withoutFolder(was.rule) } } : k;
        }),
      );
      return rules.every((k, i) => k === file.rules[i]) ? file : { ...file, rules };
    }).catch(() => undefined);
    return this.list;
  }

  // What people do with them ------------------------------------------------------------------------

  /** A new rule, or a changed one in its place. `folder` is a path: one that is not there yet is made with the first paper. */
  async save(rule: FilingRule, folder: string | null): Promise<KeptRule> {
    const at = folder === null ? null : ((await this.app?.library?.repo.findFolderByPath(folder)) ?? null);
    const next: KeptRule = { rule: { ...rule, action: { ...withoutFolder(rule), ...(at ? { moveToFolderId: at.id } : {}) } }, folder, filed: 0 };
    await this.edit((rules) => putRule(rules, next));
    return next;
  }

  /** What was proposed becomes a rule. Always one of its own: the proposal before may have become another rule since. */
  take(p: Pick<Proposal, "rule" | "folder">, name: string): Promise<KeptRule> {
    return this.save({ ...p.rule, id: newId(), name }, p.folder);
  }

  async turn(id: string, enabled: boolean): Promise<void> {
    await this.edit((rules) => rules.map((k) => (k.rule.id === id ? { ...k, rule: { ...k.rule, enabled } } : k)));
  }

  async sort(ids: readonly string[]): Promise<void> {
    await this.edit((rules) => orderRules(rules, ids));
  }

  /** Takes it away and returns it, for whoever wants it back. */
  async remove(id: string): Promise<KeptRule | null> {
    const gone = this.file.rules.find((k) => k.rule.id === id) ?? null;
    await this.edit((rules) => rules.filter((k) => k.rule.id !== id));
    return gone;
  }
  async restore(k: KeptRule): Promise<void> {
    await this.edit((rules) => [...rules.filter((x) => x.rule.id !== k.rule.id), k]);
  }

  private async edit(fn: (rules: KeptRule[]) => KeptRule[]): Promise<void> {
    await this.change((file) => ({ ...file, rules: fn(file.rules) }));
    this.onEdit();
  }

  // Papers ----------------------------------------------------------------------------------------

  /** What the rules say about a paper that was just read. A folder that does not exist yet is made for it. */
  async rule(doc: DocumentRecord, text: string): Promise<Ruling | null> {
    const library = this.app?.library;
    if (!library) return null;
    const kept = await this.fresh();
    const rule = evaluateRules(subjectOf(doc, text), kept.map((k) => k.rule));
    const k = rule ? kept.find((x) => x.rule.id === rule.id) : undefined;
    if (!rule || !k) return null;
    const folder = k.folder === null || k.lost ? null : ((await library.repo.findFolderByPath(k.folder)) ?? (await ensureFolderPath(library.repo, library.files, k.folder, new Date())));
    return { id: rule.id, folder, tags: rule.action.addTags ?? [], byKind: ruleAsks(rule).kinds.length > 0 };
  }

  /** It has filed this paper; the folder is null when it only gave it tags. */
  async filed(id: string, paper: string, folder: string | null): Promise<void> {
    await this.change((file) => ({ ...file, rules: counted(file.rules, id, 1), ruled: ruledAfter(file.ruled, folder === null ? [] : [{ id: paper, at: folder }]) })).catch(() => undefined);
  }

  /** Papers were put into a folder by hand. Returns what there is to ask now. */
  async moved(docs: readonly ListedDocument[], to: FolderRecord, ask = true): Promise<Proposal | null> {
    const library = this.app?.library;
    if (!library || docs.length === 0) return null;
    const folders = await library.repo.listFolders();
    const ids = this.app?.settings.walletLock ? await library.repo.findFolderByKey("ids") : null;
    // What lies behind a lock is neither remembered here nor asked about.
    const open = this.app?.settings.walletLock ? docs.filter((d) => !isLocked(d, ids) && !isLocked({ type: d.type, folderPath: to.path }, ids)) : docs;
    const at = new Date().toISOString();
    let proposal: Proposal | null = null;
    await this.change((file) => {
      let next: RulesFile = { ...file, moves: withMoves(file.moves, open.map((d) => noteOf(d, to.path, at))), hand: handAfter(file.hand, docs, to, folders), ruled: ruledAfter(file.ruled, docs.map((d) => ({ id: d.id, at: null }))) };
      proposal = ask && open.length > 0 ? proposalAfter(next, to, folders) : null;
      if (proposal) next = askedNow(next, proposal);
      return next;
    }).catch(() => undefined);
    return proposal;
  }

  async decline(p: Pick<Proposal, "key">): Promise<void> {
    await this.change((file) => turnedDown(file, p)).catch(() => undefined);
  }

  get declined(): readonly string[] {
    return this.file.no;
  }

  /** The papers these rules look at, without those behind the lock. Those on which the words of a rule stand come with their text. */
  async papers(asked: readonly Pick<FilingRule, "conditions" | "match">[]): Promise<(ListedDocument & { text?: string })[]> {
    const library = this.app?.library;
    if (!library) return [];
    const ids = this.app?.settings.walletLock ? await library.repo.findFolderByKey("ids") : null;
    const docs = await library.repo.listDocuments({ sort: "captured_at" });
    const open = this.app?.settings.walletLock ? docs.filter((d) => !isLocked(d, ids)) : docs;
    // The database finds them faster than reading every text here.
    const texts = new Map<string, string>();
    for (const word of new Set(asked.flatMap((r) => ruleAsks(r).words))) for (const d of await library.repo.searchDocuments({ terms: [word], limit: MANY })) texts.set(d.id, d.text);
    return texts.size === 0 ? open : open.map((d) => (texts.has(d.id) ? { ...d, text: texts.get(d.id)! } : d));
  }

  /** About one paper where it lies: the rule that puts such papers there, or one that would. Null: the app does it anyway, or there is nothing to go by. */
  async like(doc: DocumentRecord): Promise<{ rule: FilingRule; folder: string; has?: KeptRule } | null> {
    const library = this.app?.library;
    if (!library || (this.app?.settings.walletLock && isLocked(doc, await library.repo.findFolderByKey("ids")))) return null;
    const kept = await this.fresh();
    const subject = subjectOf(doc);
    const has = kept.find((k) => k.rule.enabled && ruleMatches(subject, k.rule));
    if (has?.folder === doc.folderPath) return { rule: has.rule, folder: doc.folderPath, has };
    if (isUsualPlace(doc, await library.repo.listFolders())) return null;
    const rule = ruleLike([subject], doc.folderPath);
    return rule && { rule, folder: doc.folderPath };
  }

  /** What the rules mean for the papers that are there: see `fitsOf`. */
  async fits(): Promise<Map<string, Fit>> {
    const library = this.app?.library;
    if (!library) return new Map();
    const kept = await this.fresh();
    return fitsOf(kept, await this.papers(kept.map((k) => k.rule)), await library.repo.listFolders(), this.file);
  }

  /** What a rule would do with the papers that are there. */
  async trial(tried: KeptRule): Promise<Trial[]> {
    const library = this.app?.library;
    if (!library) return [];
    const kept = await this.fresh();
    return tryRule(tried, kept, await this.papers([tried.rule, ...kept.map((k) => k.rule)]), await library.repo.listFolders(), this.file);
  }

  /** Files these papers as the rule says. Returns the way back. */
  async apply(id: string, trials: readonly Trial[]): Promise<{ done: number; undo: () => Promise<void> }> {
    const { library, deps } = this.app ?? {};
    if (!library || !deps) return { done: 0, undo: async () => undefined };
    const { hand, ruled } = this.file;
    const back: { doc: ListedDocument; tags: string[]; to: string | null }[] = [];
    try {
      for (const { doc, to, tags } of trials) {
        const now = await library.repo.getDocument(doc.id);
        // (Meanwhile in the trash, or somewhere else.)
        if (!now || now.trashedAt || now.folderPath !== doc.folderPath) continue;
        // (Whoever let it go there has looked where it belongs.)
        if (tags.length > 0 || (to !== null && now.needsReview)) await updateDocumentMeta(doc.id, (d) => ({ tags: [...new Set([...d.tags, ...tags])], ...(to === null ? {} : { needsReview: false }) }), deps);
        const folder = to === null ? null : ((await library.repo.findFolderByPath(to)) ?? (await ensureFolderPath(library.repo, library.files, to, new Date())));
        back.push({ doc: now, tags, to: folder?.path ?? null });
        if (folder) await moveDocument(doc.id, folder, deps);
      }
    } finally {
      const moved = back.filter((b) => b.to !== null).map((b) => ({ id: b.doc.id, at: b.to }));
      await this.change((file) => ({ ...file, rules: counted(file.rules, id, back.length), hand: file.hand.filter((h) => !moved.some((m) => m.id === h)), ruled: ruledAfter(file.ruled, moved) })).catch(() => undefined);
    }
    return {
      done: back.length,
      undo: async () => {
        for (const b of back) await putBack(b, deps);
        // How they came to where they are is what it was, too.
        const again = hand.filter((h) => back.some((b) => b.doc.id === h));
        await this.change((file) => ({
          ...file,
          rules: counted(file.rules, id, -back.length),
          hand: [...new Set([...file.hand, ...again])],
          ruled: ruledAfter(file.ruled, back.filter((b) => b.to !== null).map((b) => ({ id: b.doc.id, at: ruled[b.doc.id] ?? null }))),
        })).catch(() => undefined);
      },
    };
  }

  // The same rules elsewhere -----------------------------------------------------------------------

  /**
   * Takes over what was changed at the place the library is synced with. Returns the set that has to go there, null when it
   * is there already. `theirs` is asked with what both sides last agreed on.
   */
  private async takeOver(library: NonNullable<App["library"]>, target: string, theirs: (agreed: readonly FilingRule[]) => readonly FilingRule[], etag?: string): Promise<FilingRule[] | null> {
    let send: FilingRule[] | null = null;
    await this.change(async (file) => {
      if (this.app?.library !== library) return file;
      const same = file.server?.target === target;
      const base = same ? file.server!.rules : [];
      const there = theirs(base);
      const mine = toShare(file.rules);
      const merged = mergeRules(base, mine, there);
      if (!sameRules(merged, there)) send = merged;
      const kept = sameRules(merged, mine) ? file.rules : fromShared(merged, file.rules, await library.repo.listFolders());
      // Before it is there the other side does not know it: the old base stays until it has answered.
      const agreed = same && file.server!.etag === etag && sameRules(base, merged);
      return kept === file.rules && (send || agreed) ? file : { ...file, rules: kept, ...(send ? {} : { server: { target, rules: merged, ...(etag ? { etag } : {}) } }) };
    });
    return send;
  }

  /** Makes the set here and the one on the server the same. */
  async exchange(server: RulesServer): Promise<void> {
    const library = this.app?.library;
    if (!library) return;
    const call = <T>(route: `${"GET" | "POST" | "PUT"} ${string}`, body?: unknown) => serverCall<T>(server.fetch, server.baseUrl, route, { token: server.token, ...(body === undefined ? {} : { body }) });
    // One after the other: a folder that a rule names was there when the rules were asked for, so one that is missing is gone.
    const rules = await call<FilingRule[]>("GET /v1/rules");
    const folders = await call<ServerFolder[]>("GET /v1/folders");
    if (!Array.isArray(rules) || !Array.isArray(folders) || !(await this.load())) return;
    const theirs = fromServer(rules, folders, await library.repo.listFolders(), this.file.rules);
    const list = await this.takeOver(library, server.target, () => theirs.rules);
    if (!list) return;
    const known = [...folders];
    const folderId = async (path: string): Promise<string | null> => {
      let parentId: string | null = null;
      let way = "";
      for (const name of path.split("/")) {
        way = way ? `${way}/${name}` : name;
        let f: ServerFolder | undefined = known.find((x) => x.path.toLowerCase() === way.toLowerCase());
        if (!f) known.push((f = await call<ServerFolder>("POST /v1/folders", { name, parentId })));
        parentId = f.id;
      }
      return parentId;
    };
    const body: FilingRule[] = [];
    for (const r of list) {
      const path = r.action.moveToFolderId;
      const id = path === undefined ? undefined : await folderId(path);
      body.push({ ...r, action: { ...withoutFolder(r), ...(id ? { moveToFolderId: id } : {}) } });
    }
    await call("PUT /v1/rules", [...body, ...theirs.foreign.map((r, i) => ({ ...r, order: body.length + i }))]);
    await this.change((file) => ({ ...file, server: { target: server.target, rules: list } }));
  }

  /**
   * The same with a place that only keeps files (WebDAV, S3): there the set lies in the library, where it lies here, and a
   * new phone has it from there. A file that is damaged or was deleted says nothing about the rules: it is written again.
   */
  async exchangeFile(target: string, root: string, place: Pick<StorageProvider, "stat" | "read" | "write">): Promise<void> {
    const library = this.app?.library;
    if (!library || !(await this.load())) return;
    const path = joinPath(root, RULES_FILE);
    const at = await place.stat(path);
    const last = this.file.server?.target === target ? this.file.server : undefined;
    if (at?.etag && at.etag === last?.etag && sameRules(last.rules, toShare(this.file.rules))) return;
    const theirs = at ? fromSharedFile(utf8Decode(await place.read(at.id)), await library.repo.listFolders()) : null;
    const news = await this.takeOver(library, target, (agreed) => theirs ?? agreed, theirs ? at?.etag : undefined);
    const list = news ?? (theirs ? null : toShare(this.file.rules));
    if (!list || (!at && list.length === 0)) return;
    // Without its own folder the library is not there (another name, a disk that is not connected). The next pass tells;
    // a folder made here would look as if everything in it had been deleted.
    if (!at && !(await place.stat(libraryPaths(root).readme))) return;
    const written = await place.write(path, utf8Encode(sharedFile(list)), { contentType: "application/json", ...(!at ? { ifNoneMatch: "*" as const } : at.etag ? { ifMatch: at.etag } : {}) });
    await this.change((file) => ({ ...file, server: { target, rules: list, ...(written.etag ? { etag: written.etag } : {}) } }));
  }
}

/** The paper as it was: its folder, its tags, whether it was to be sorted, and its own file name, which another one may have had in the other folder. */
async function putBack({ doc, tags, to }: { doc: ListedDocument; tags: string[]; to: string | null }, deps: DocumentDeps): Promise<void> {
  const now = await deps.repo.getDocument(doc.id);
  if (!now || now.trashedAt) return;
  if (tags.length > 0 || doc.needsReview !== now.needsReview) await updateDocumentMeta(doc.id, (d) => ({ tags: d.tags.filter((x) => !tags.includes(x)), needsReview: doc.needsReview }), deps);
  if (to === null || now.folderPath === doc.folderPath) return;
  const home = (await deps.repo.getFolder(doc.folderId)) ?? (await deps.repo.findFolderByPath(doc.folderPath)) ?? (await ensureFolderPath(deps.repo, deps.files, doc.folderPath, new Date()));
  if (!home) return;
  const there = await moveDocument(doc.id, home, deps);
  const name = doc.fileName.replace(/\.pdf$/i, "");
  if (there.fileName !== doc.fileName && there.title === doc.title) await renameDocument(doc.id, doc.title, name, deps);
}

const counted = (rules: readonly KeptRule[], id: string, more: number): KeptRule[] => rules.map((k) => (k.rule.id === id ? { ...k, filed: Math.max(0, k.filed + more) } : k));

function withoutFolder(rule: FilingRule): FilingRule["action"] {
  const { moveToFolderId: _id, ...action } = rule.action;
  return action;
}

export const rules = new Rules();

export const useRules = (): readonly KeptRule[] => useSyncExternalStore(rules.subscribe, rules.get);
