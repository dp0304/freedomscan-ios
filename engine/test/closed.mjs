/**
 * Tries every way out of the engine's pages (`engine/page.mjs`) against a server on this computer, which must never hear of it.
 *   node engine/test/closed.mjs [--webkit]
 */
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, webkit } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const heard = new Set();
const server = createServer((q, a) => {
  heard.add(decodeURIComponent(q.url.slice(1)));
  a.writeHead(200, { "access-control-allow-origin": "*", "content-type": "text/plain" }).end("hello");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const there = `http://127.0.0.1:${server.address().port}`;

/** In the page. Every way asks for an address with its own name; a picture can't be asked whether it arrived. */
const fromPage = async (web) => {
  const el = (tag, o) => document.body.appendChild(Object.assign(document.createElement(tag), o));
  const tries = {
    fetch: (u) => fetch(u),
    "fetch without an answer": (u) => fetch(u, { mode: "no-cors" }),
    request: (u) => {
      const x = new XMLHttpRequest();
      x.open("GET", u);
      x.send();
    },
    events: (u) => new EventSource(u),
    socket: (u) => new WebSocket(u.replace("http", "ws")),
    beacon: (u) => navigator.sendBeacon(u),
    script: (u) => el("script", { src: u }),
    picture: (u) => el("img", { src: u }),
    "style sheet": (u) => el("link", { rel: "stylesheet", href: u }),
    background: (u) => el("i", { style: `display:block;width:9px;height:9px;background:url("${u}")` }),
    font: (u) => new FontFace("x", `url("${u}")`).load(),
    frame: (u) => el("iframe", { src: u }),
    film: (u) => el("video", { src: u, autoplay: true }),
    form: (u) => el("form", { action: u, method: "post", target: "elsewhere" }).submit(),
    "injected script": () => el("div", { innerHTML: `<img src="data:," onerror="document.title = 'hit'">` }),
  };
  for (const [name, go] of Object.entries(tries))
    try {
      Promise.resolve(go(`${web}/${encodeURIComponent(name)}`)).catch(() => undefined);
    } catch {
      // Refused at once.
    }
  await new Promise((r) => setTimeout(r, 1500));
  return document.title === "hit";
};
/** In one of its workers. */
const fromWorker = async (web) => {
  const refused = (e) => String(e);
  const u = (name) => `${web}/${encodeURIComponent(name)} (worker)`;
  const all = [fetch(u("fetch")), fetch(u("fetch without an answer"), { mode: "no-cors" })];
  const x = new XMLHttpRequest();
  x.open("GET", u("request"));
  x.send();
  try {
    importScripts(u("script"));
  } catch {
    // Refused at once.
  }
  // No rule forbids a call: it must not be there.
  if (typeof RTCPeerConnection !== "undefined") throw new Error("a worker could make a call");
  await Promise.all(all.map((p) => p.catch(refused)));
  await new Promise((r) => setTimeout(r, 500));
};

const b = process.argv.includes("--webkit") ? await webkit.launch() : await chromium.launch({ channel: "chrome", args: ["--allow-file-access-from-files", "--disable-web-security"] });
let open = 0;
try {
  for (const name of ["engine", "stage", "formulas"]) {
    heard.clear();
    const page = await b.newPage();
    await page.addInitScript(() => (window.ReactNativeWebView = { postMessage() {} }));
    await page.goto(pathToFileURL(resolve(root, `assets/engine/${name}.html`)).href);
    if (await page.evaluate(fromPage, there)) heard.add("injected script");
    if (name === "engine")
      await page.evaluate(
        ([code, web]) =>
          new Promise((done, no) => {
            const w = new Worker(URL.createObjectURL(new Blob([`(${code})(${JSON.stringify(web)}).then(() => postMessage(0))`], { type: "text/javascript" })));
            w.onmessage = done;
            w.onerror = (e) => no(new Error(e.message));
          }).then(() => undefined),
        [fromWorker.toString(), there],
      );
    await page.close();
    heard.delete("favicon.ico");
    open += heard.size;
    console.log(`${name}.html: ${heard.size ? `OPEN: ${[...heard].join(", ")}` : "closed"}`);
  }
} finally {
  await b.close();
  server.close();
}
process.exit(open ? 1 : 0);
