/** One bundle for the page and its workers: the page starts workers from its own script text. */
import { startPage } from "./page.ts";
import { startWorker } from "./worker.ts";

if (typeof document === "undefined") startWorker();
else startPage((document.currentScript as HTMLScriptElement).textContent ?? "");
