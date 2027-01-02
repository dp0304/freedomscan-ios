/** Addresses the app is opened with while it runs: the menu on its icon, the tile, the widget, links. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const went: string[] = [];
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-router", () => ({ router: Object.fromEntries(["push", "replace", "dismissTo"].map((how) => [how, (to: string) => went.push(`${how} ${to}`)])) }));
vi.mock("../src/native/incoming.ts", () => ({ tellIncoming: () => went.push("files") }));
const google = vi.hoisted(() => ({ heard: [] as string[] }));
vi.mock("../src/native/google.ts", () => ({ googleAnswered: (a: string) => void google.heard.push(a) }));
const { enter, now } = await import("../src/native/entry.ts");
const { redirectSystemPath } = await import("../app/+native-intent.ts");

describe("addresses from outside", () => {
  beforeEach(() => {
    went.length = 0;
    Object.assign(now, { front: "/", welcomed: true });
  });

  it("opens a screen on top of what is there", () => {
    enter("freedomscan://camera?mode=document");
    enter("freedomscan:///document/a1");
    expect(went).toEqual(["push /camera?mode=document", "push /document/a1"]);
  });

  it("does not start a second camera", () => {
    now.front = "/camera";
    enter("freedomscan://camera?mode=id_card");
    expect(went).toEqual(["replace /camera?mode=id_card"]);
  });

  it("goes back to the home that is there instead of laying a second one on it", () => {
    now.front = "/document/a1";
    for (const url of ["freedomscan://", "freedomscan:///", "freedomscan://?from=widget"]) enter(url);
    expect(went).toEqual(["dismissTo /", "dismissTo /", "dismissTo /"]);
  });

  it("opens what used to be a tab on top, so that back leads home", () => {
    for (const url of ["freedomscan://documents", "freedomscan://tools", "freedomscan://me"]) enter(url);
    expect(went).toEqual(["push /documents", "push /tools", "push /me"]);
  });

  it("takes no picture from the network", () => {
    const later = (path: string) => (went.length = 0, redirectSystemPath({ path, initial: false }), went[0]?.replace("push ", ""));
    const first = (path: string) => redirectSystemPath({ path, initial: true });
    for (const go of [later, (path: string) => `/${first(path)?.replace("freedomscan://", "")}`]) {
      for (const tool of ["solve?photo", "id-photo?photo", "count?photo", "photo-hd?photo", "stamp-camera?photo", "qr?image"]) {
        const [screen, name] = tool.split("?");
        expect(go(`freedomscan://tools/${tool}=https%3A%2F%2Fexample.org%2Fa.jpg`)).toBe(`/tools/${screen}`);
        expect(go(`freedomscan://tools/${tool}=file:///data/a%20b.jpg`)).toBe(`/tools/${tool}=file:///data/a%20b.jpg`);
        expect(go(`freedomscan://tools/${screen}?a=1&${name}=content%3A%2F%2Fmedia%2F7&b=2`)).toBe(`/tools/${screen}?a=1&${name}=content%3A%2F%2Fmedia%2F7&b=2`);
      }
      // Written so that it can be missed.
      for (const sly of ["photo=//example.org/a.jpg", "p%68oto=http://example.org", "pho\nto=http://example.org", "photo=%20http://example.org", "photo=HTTP://example.org", "photo=data:,", "photo=%", "photo=filex://example.org", "image=http://example.org&photo=ftp://example.org"])
        expect(go(`freedomscan://tools/solve?${sly}`), sly).toBe("/tools/solve");
      expect(go("freedomscan://tools/solve?photo=file:///a.jpg&photo=http://example.org")).toBe("/tools/solve?photo=file:///a.jpg");
      expect(go("freedomscan://search?q=photo%3Dhttp")).toBe("/search?q=photo%3Dhttp");
    }
    expect([first("freedomscan://expo-sharing"), later("freedomscan://expo-sharing")]).toEqual(["/", "files"]);
  });

  it("gives Google's answer to the screen that asked, and never writes it into an address", () => {
    const back = "app.freedomscan.dev:/oauth2redirect?state=s&code=4%2F0Abc";
    expect(redirectSystemPath({ path: back, initial: false })).toBeNull();
    // Android had ended the app behind the browser: it starts as always, and opens the screen once the library is there.
    expect(redirectSystemPath({ path: back, initial: true })).toBe("/");
    expect(went).toEqual([]);
    expect(google.heard).toEqual([back, back]);
  });

  it("leads nobody around the first steps", () => {
    now.welcomed = false;
    enter("freedomscan://documents");
    expect(went).toEqual([]);
  });
});
