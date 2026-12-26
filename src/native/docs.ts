/**
 * `docs`: documents as editable pages, bound to the open library. One object for the whole app; calls
 * made before the library is open wait for it.
 *
 *   const docs = useDocs();
 *   const state = await docs.state(id);
 *   <Image source={{ uri: docs.uri(state.pages[0].thumb) }} />
 *
 * The API is described in `src/lib/library/docs-api.ts`, the stored model in `pages.ts`.
 */
import type { DocsApi } from "../lib/library/docs-api.ts";
import { DocsError, type OcrApi, type PageOcr } from "../lib/library/pages.ts";

export type * from "../lib/library/docs-api.ts";
export type {
  DocChange,
  DocState,
  DocStatus,
  DocVersion,
  NewPage,
  OcrApi,
  OcrRequest,
  PageOcr,
  PagePhoto,
  PageRender,
  PageState,
  VersionNote,
} from "../lib/library/pages.ts";
export { DocsError, docThumbUri } from "../lib/library/pages.ts";

let bound: DocsApi | null = null;
let waiting: ((api: DocsApi) => void)[] = [];
/** What recognises text; every library that opens gets it. */
let reader: OcrApi | null = null;

/** Called by the app when the library opens (and with null when it closes). */
export function bindDocs(api: DocsApi | null): void {
  bound = api;
  if (!api) return;
  if (reader) api.setOcr(reader);
  const w = waiting;
  waiting = [];
  for (const fn of w) fn(api);
}

function ready(): Promise<DocsApi> {
  return bound ? Promise.resolve(bound) : new Promise((resolve) => waiting.push(resolve));
}

function now(): DocsApi {
  if (!bound) throw new DocsError("library_closed", "the library is not open yet");
  return bound;
}

/** The text of a picture that is no page of a document (a question that was just photographed); null while recognition is not there. */
export const readPicture = async (uri: string, o: { languages?: string[]; signal?: AbortSignal } = {}): Promise<PageOcr | null> => (reader ? reader.page(uri, { urgent: true, ...o }) : null);

export const docs: DocsApi = {
  // These answer at once, so they need the open library.
  uri: (path) => now().uri(path),
  status: (docId) => bound?.status(docId) ?? { pdf: "waiting", reading: 0 },
  onChange: (docId, fn) => {
    let stop: (() => void) | null = null;
    let stopped = false;
    void ready().then((api) => {
      if (!stopped) stop = api.onChange(docId, fn);
    });
    return () => {
      stopped = true;
      stop?.();
    };
  },
  setOcr: (api) => {
    reader = api;
    bound?.setOcr(api);
  },

  state: async (...a) => (await ready()).state(...a),
  ensurePageImage: async (...a) => (await ready()).ensurePageImage(...a),
  ensurePdf: async (...a) => (await ready()).ensurePdf(...a),
  pageText: async (...a) => (await ready()).pageText(...a),
  create: async (...a) => (await ready()).create(...a),
  importFiles: async (...a) => (await ready()).importFiles(...a),
  insertPages: async (...a) => (await ready()).insertPages(...a),
  removePages: async (...a) => (await ready()).removePages(...a),
  orderPages: async (...a) => (await ready()).orderPages(...a),
  rotatePages: async (...a) => (await ready()).rotatePages(...a),
  replaceImage: async (...a) => (await ready()).replaceImage(...a),
  setPageText: async (...a) => (await ready()).setPageText(...a),
  readPageAgain: async (...a) => (await ready()).readPageAgain(...a),
  readFor: async (...a) => (await ready()).readFor(...a),
  unknownScripts: async (...a) => (await ready()).unknownScripts(...a),
  replacePages: async (...a) => (await ready()).replacePages(...a),
  setLayers: async (...a) => (await ready()).setLayers(...a),
  fillForm: async (...a) => (await ready()).fillForm(...a),
  copyPages: async (...a) => (await ready()).copyPages(...a),
  movePages: async (...a) => (await ready()).movePages(...a),
  split: async (...a) => (await ready()).split(...a),
  merge: async (...a) => (await ready()).merge(...a),
  duplicate: async (...a) => (await ready()).duplicate(...a),
  beginEdit: async (...a) => (await ready()).beginEdit(...a),
  endEdit: async (...a) => (await ready()).endEdit(...a),
  sessionPage: async (...a) => (await ready()).sessionPage(...a),
  applySessionPage: async (...a) => (await ready()).applySessionPage(...a),
  versions: async (...a) => (await ready()).versions(...a),
  versionState: async (...a) => (await ready()).versionState(...a),
  restoreVersion: async (...a) => (await ready()).restoreVersion(...a),
  undoLast: async (...a) => (await ready()).undoLast(...a),
  canUndo: async (...a) => (await ready()).canUndo(...a),
  encrypt: async (...a) => (await ready()).encrypt(...a),
  settle: async () => (await ready()).settle(),
};

/** The documents API (the same object everywhere; a hook so that screens read naturally). */
export function useDocs(): DocsApi {
  return docs;
}
