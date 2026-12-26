/**
 * The pages the app shows or runs in a web view: self-contained, and closed to the network. Whatever stands in a PDF, a Word
 * file or a picture they open, they load files of the phone and what they made themselves, and nothing can be sent anywhere:
 * the browser refuses it. `engine/test/closed.mjs` tries every way out.
 *
 * No browser has a rule against calls (WebRTC) yet. Workers can't make any, and files are only opened there.
 */

/** The phone itself. */
const HERE = "file: blob: data:";

/**
 * What a page may do on top of showing itself. `files`: read files, draw pictures, use fonts it was given. `parts`: run its
 * other scripts (`assets/engine/*.bin`, read as files) and networks, also in workers, which inherit all of this.
 */
const MAY = {
  files: { "connect-src": HERE, "img-src": HERE, "font-src": HERE },
  parts: { "script-src": "'nonce-fs' 'unsafe-eval'", "worker-src": "blob:" },
};

/** @param {{ title: string; viewport?: string; may?: (keyof typeof MAY)[]; head?: string; body?: string; js: string }} page */
export function pageOf({ title, viewport = "", may = [], head = "", body = "", js }) {
  const rules = Object.assign({ "default-src": "'none'", "base-uri": "'none'", "form-action": "'none'", "style-src": "'unsafe-inline'", "font-src": "data:", "script-src": "'nonce-fs'" }, ...may.map((m) => MAY[m]));
  const rule = Object.entries(rules).map(([k, v]) => `${k} ${v}`).join(";");
  return (
    `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${rule}">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1${viewport}"><title>${title}</title>${head}</head>` +
    `<body>${body}<script nonce="fs">${js.replaceAll("</script", "<\\/script")}</script></body></html>`
  );
}
