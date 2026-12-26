import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Page = { title: string; viewport?: string; may?: ("files" | "parts")[]; head?: string; body?: string; js: string };
const { pageOf } = (await import(new URL("../engine/page.mjs", import.meta.url).href)) as { pageOf: (page: Page) => string };

describe("the engine's pages", () => {
  it("may load files of the phone and nothing from the network", () => {
    for (const may of [[], ["files"], ["files", "parts"]] as Page["may"][]) {
      const html = pageOf({ title: "t", may, head: "<style>b{}</style>", js: "1" });
      const rule = /^<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? "";
      const said = Object.fromEntries(rule.split(";").map((r) => [r.slice(0, r.indexOf(" ")), r.slice(r.indexOf(" ") + 1).split(" ")]));
      expect(said).toMatchObject({ "default-src": ["'none'"], "base-uri": ["'none'"], "form-action": ["'none'"] });
      const allowed = new Set(Object.values(said).flat());
      for (const no of ["'none'", "'nonce-fs'", "'unsafe-inline'", "'unsafe-eval'", "file:", "blob:", "data:"]) allowed.delete(no);
      expect([...allowed]).toEqual([]);
      expect(said["script-src"]).toEqual(may?.includes("parts") ? ["'nonce-fs'", "'unsafe-eval'"] : ["'nonce-fs'"]);
    }
  });

  it("are all made there", () => {
    for (const f of ["build.mjs", "stage/build.mjs", "math/build.mjs"]) {
      const code = readFileSync(new URL(`../engine/${f}`, import.meta.url), "utf8");
      expect(code, f).toContain("pageOf({");
      expect(code, f).not.toMatch(/<!doctype/i);
    }
  });

  it("can hold a script that speaks of scripts", () => {
    expect(pageOf({ title: "t", js: 'x = "</script>"' })).toContain('<script nonce="fs">x = "<\\/script>"</script></body>');
  });
});
