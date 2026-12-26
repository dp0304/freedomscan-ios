import { describe, expect, it } from "vitest";
import { SyncError } from "@freedomscan/sync";
import { causeOf, syncCause } from "../src/lib/causes.ts";
import { APP_CATALOG } from "../src/lib/i18n/app-catalog.ts";

/** As Android, Hermes, the WebView and the libraries put it. */
const MESSAGES: Record<string, string[]> = {
  "er.space": [
    "java.io.IOException: write failed: ENOSPC (No space left on device)",
    "Error code 13: database or disk is full",
    "Not enough storage to copy the file",
  ],
  "er.memory": [
    "java.lang.OutOfMemoryError: Failed to allocate a 34560012 byte allocation with 25165824 free bytes and 29MB until OOM",
    "RangeError: Array buffer allocation failed",
    "std::bad_alloc",
    "Uncaught RangeError: Out of memory",
  ],
  "er.offline": [
    "TypeError: Network request failed",
    "fetch failed: Unable to resolve host \"example.com\": No address associated with hostname",
    "java.net.SocketTimeoutException: timeout: connect timed out",
    "Failed to connect to /10.0.2.2:8080",
    "Connection refused",
    "ECONNRESET",
  ],
  "er.fileGone": [
    "ENOENT: no such file or directory, open '/data/user/0/…/a.pdf'",
    "java.io.FileNotFoundException: /storage/emulated/0/Documents/a.pdf (No such file or directory)",
    "File 'file:///data/a.pdf' does not exist",
    // A file shared by an app that did not let go of it: the copy was never made.
    "Call to function 'FileSystemFile.copy' has been rejected.\n→ Caused by: java.nio.file.NoSuchFileException: /data/user/0/app/cache/expo-sharing/1/276",
  ],
};

describe("the cause of an error", () => {
  it("is told from what the system says", () => {
    for (const [cause, messages] of Object.entries(MESSAGES)) for (const m of messages) expect(causeOf(m), m).toBe(cause);
  });

  it("is not guessed", () => {
    for (const m of ["Cannot read property 'pages' of undefined", "The database connection is not open", "page 3: no text", "Property 'offline' doesn't exist", ""]) expect(causeOf(m), m).toBeNull();
  });

  it("has a sentence in the languages of the app", () => {
    for (const cause of [...Object.keys(MESSAGES), "er.failed"]) expect((APP_CATALOG as unknown as Record<string, readonly string[]>)[cause]).toHaveLength(3);
  });
});

describe("why a backup place did not answer", () => {
  it("is told without the address and the page the server sent", () => {
    const html = "webdav: HTTP 500 PUT https://nas.example.com/dav/a.pdf \u2014 <html><head><title>Internal Server Error</title>";
    expect(syncCause(html)).toEqual({ key: "er.sync.server", status: "500" });
    expect(syncCause(new SyncError("rate_limited", "webdav: HTTP 429 PROPFIND https://nas.example.com/dav/"))).toEqual({ key: "er.sync.server", status: "429" });
  });

  it("names what the user can do something about", () => {
    expect(syncCause("webdav: HTTP 401 PROPFIND https://nas.example.com/dav/").key).toBe("er.sync.auth");
    expect(syncCause(new SyncError("offline", "webdav: network unavailable (Network request failed)")).key).toBe("er.sync.offline");
    // The server is switched off: the phone's fetch, in its words.
    expect(syncCause("fetch failed: java.net.ConnectException: Failed to connect to /10.0.2.2:8099").key).toBe("er.sync.offline");
    expect(syncCause("a.pdf: webdav: HTTP 507 PUT https://nas.example.com/dav/a.pdf").key).toBe("er.sync.full");
    // An ordinary web page where the server should be.
    expect(syncCause(new SyncError("server", "freedomscan: invalid JSON from https://example.com/")).key).toBe("er.sync.address");
  });

  it("does not put a mistake of the app down to the server", () => {
    expect(syncCause("Property 'leavable' doesn't exist")).toEqual({ key: "er.failed" });
    expect(syncCause(new TypeError("undefined is not a function"))).toEqual({ key: "er.failed" });
  });
});
