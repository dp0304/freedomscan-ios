import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { certain, fromAndroid, placeName, type AndroidAddress } from "../src/lib/pictures/place.ts";
import { bestKnown, better, findPlace, isRough, kilometres, metres, type Fix, type Phone, type Where, type WhereState } from "../src/lib/pictures/position.ts";

const HOME = { lat: 25.033, lon: 121.5654 };
/** `north`: metres north of home. `age`: seconds. */
const fix = (o: { north?: number; accuracy?: number | null; age?: number } = {}): Fix => ({ lat: HOME.lat + (o.north ?? 0) / 111_195, lon: HOME.lon, accuracy: o.accuracy === undefined ? 5 : o.accuracy, altitude: null, at: Date.now() - (o.age ?? 0) * 1000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-25T20:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

/** A phone whose sources answer after so many seconds; `null` as the answer: it has none. */
function phoneWith(o: { leave?: "exact" | "rough" | null; enabled?: boolean; known?: Fix[]; answers?: [seconds: number, answer: () => Fix | null][] }) {
  const stopped = vi.fn();
  const phone: Phone = {
    leave: async () => (o.leave === undefined ? "exact" : o.leave),
    enabled: async () => o.enabled ?? true,
    known: async () => o.known ?? [],
    measure: () => ({ answers: (o.answers ?? []).map(([s, a]) => new Promise((done) => setTimeout(() => done(a()), s * 1000))), stop: stopped }),
  };
  return { phone, stopped };
}

/** Looks once and writes down what was said, with the second it was said in. */
function look(phone: Phone, o: { before?: Where | null; name?: (f: Fix) => Promise<string> } = {}) {
  const start = Date.now();
  const said: string[] = [];
  const states: WhereState[] = [];
  const stop = new AbortController();
  const done = findPlace(phone, {
    ask: true,
    before: o.before ?? null,
    name: o.name ?? (async (f) => `house ${Math.round(metres(f, HOME))}`),
    signal: stop.signal,
    say: (s) => {
      const text = s.state === "found" ? `${s.where.place || "no address"} ±${s.where.accuracy}` : s.state;
      if (said.at(-1)?.split(" @")[0] !== text) said.push(`${text} @${Math.round((Date.now() - start) / 1000)}`);
      states.push(s);
    },
  }).then(() => said.push(`end @${Math.round((Date.now() - start) / 1000)}`));
  return { said, states, stop, done };
}
const all = async (l: { done: Promise<unknown> }) => {
  await vi.advanceTimersByTimeAsync(60_000);
  await l.done;
};

describe("choosing among positions", () => {
  const now = () => Date.now();

  it("knows how far apart two places are", () => {
    expect(metres(HOME, fix({ north: 1000 }))).toBeCloseTo(1000, 0);
    expect(metres({ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 })).toBeCloseTo(22_239, 0);
  });

  it("stays with an answer that is as good, or the address would jump from door to door", () => {
    expect(better(fix({ north: 12, accuracy: 15 }), fix({ accuracy: 20, age: 1 }), now())).toBe(false);
    expect(better(fix({ north: 12, accuracy: 6 }), fix({ accuracy: 20, age: 1 }), now())).toBe(true);
  });

  it("follows somebody who walked on, but not a rough answer that can't tell", () => {
    expect(better(fix({ north: 60, accuracy: 5 }), fix({ accuracy: 5, age: 60 }), now())).toBe(true);
    expect(better(fix({ north: 60, accuracy: 500 }), fix({ accuracy: 5, age: 60 }), now())).toBe(false);
    // In a car: also a rough one is right when it says "five kilometres from there".
    expect(better(fix({ north: 5000, accuracy: 500 }), fix({ accuracy: 5, age: 60 }), now())).toBe(true);
  });

  it("takes of what the phone knew only what is fresh and exact enough", () => {
    expect(bestKnown([fix({ age: 121 }), fix({ accuracy: 201 }), fix({ accuracy: null })], now())).toBeNull();
    expect(bestKnown([fix({ accuracy: 30, age: 100 }), fix({ accuracy: 100, age: 5 }), fix({ accuracy: 180, age: 0 })], now())?.accuracy).toBe(100);
    expect(bestKnown([fix({ accuracy: 2000 })], now(), true)?.accuracy).toBe(2000);
    expect(bestKnown([fix({ accuracy: 2000, age: 700 })], now(), true)).toBeNull();
  });
});

describe("one look for the place", () => {
  it("shows a good answer at once and puts a better one in its place", async () => {
    const { phone, stopped } = phoneWith({ answers: [[1, () => fix({ north: 30, accuracy: 40 })], [6, () => fix({ accuracy: 8 })], [30, () => null]] });
    const l = look(phone);
    await all(l);
    // Eight metres are as good as it gets: the third source is not waited for.
    expect(l.said).toEqual(["house 30 ±40 @1", "house 0 ±8 @6", "end @6"]);
    expect(stopped).toHaveBeenCalled();
  });

  it("begins with what the phone knows already", async () => {
    const l = look(phoneWith({ known: [fix({ north: 10, accuracy: 60, age: 50 })], answers: [[3, () => fix({ accuracy: 9 })]] }).phone);
    await all(l);
    expect(l.said).toEqual(["house 10 ±60 @0", "house 0 ±9 @3", "end @3"]);
  });

  it("keeps a rough answer to itself while a better one may come", async () => {
    const soon = look(phoneWith({ answers: [[1, () => fix({ north: 900, accuracy: 1500 })], [3, () => fix({ accuracy: 12 })]] }).phone);
    await all(soon);
    expect(soon.said).toEqual(["house 0 ±12 @3", "end @3"]);
    const late = look(phoneWith({ answers: [[1, () => fix({ north: 900, accuracy: 1500 })], [9, () => fix({ accuracy: 12 })]] }).phone);
    await all(late);
    expect(late.said).toEqual(["house 900 ±1500 @4", "house 0 ±12 @9", "end @9"]);
  });

  it("is content with the approximate place, if that is all it may know", async () => {
    const l = look(phoneWith({ leave: "rough", answers: [[1, () => fix({ accuracy: 2000 })], [2, () => fix({ accuracy: 2000 })]] }).phone);
    await all(l);
    expect(l.said).toEqual(["house 0 ±2000 @1", "end @2"]);
    // Android measures that one every ten minutes only: whoever asks again after three would get silence for half a minute.
    const again = look(phoneWith({ leave: "rough", known: [fix({ accuracy: 2000, age: 170 })], answers: [[30, () => null], [30, () => null]] }).phone);
    await all(again);
    expect(again.said).toEqual(["house 0 ±2000 @0", "end @0"]);
  });

  it("stops after fifteen seconds with what it has", async () => {
    const { phone, stopped } = phoneWith({ answers: [[2, () => fix({ accuracy: 35 })], [40, () => fix()]] });
    const l = look(phone);
    await all(l);
    expect(l.said).toEqual(["house 0 ±35 @2", "end @15"]);
    expect(stopped).toHaveBeenCalled();
  });

  it("says that there is nothing, and goes on listening: without help satellites take half a minute", async () => {
    const l = look(phoneWith({ answers: [[25, () => fix({ accuracy: 20 })], [1, () => null]] }).phone);
    await all(l);
    expect(l.said).toEqual(["none @15", "house 0 ±20 @25", "end @25"]);
    const never = look(phoneWith({ answers: [[1, () => null], [30, () => null]] }).phone);
    await all(never);
    expect(never.said).toEqual(["none @15", "end @30"]);
    const nobody = look(phoneWith({}).phone);
    await all(nobody);
    expect(nobody.said).toEqual(["none @0", "end @0"]);
  });

  it("says why it can't look", async () => {
    const no = look(phoneWith({ leave: null }).phone);
    await all(no);
    expect(no.said).toEqual(["denied @0", "end @0"]);
    const off = look(phoneWith({ enabled: false }).phone);
    await all(off);
    expect(off.said).toEqual(["disabled @0", "end @0"]);
  });

  it("doesn't wait for an address that doesn't come", async () => {
    const answers: [number, () => Fix][] = [[1, () => fix({ accuracy: 8 })]];
    const slow = look(phoneWith({ answers }).phone, { name: () => new Promise((done) => setTimeout(() => done("home"), 9000)) });
    await all(slow);
    expect(slow.said).toEqual(["no address ±8 @5", "home ±8 @10", "end @10"]);
    const never = look(phoneWith({ answers }).phone, { name: () => new Promise(() => undefined) });
    await all(never);
    expect(never.said).toEqual(["no address ±8 @5", "end @16"]);
    const broken = look(phoneWith({ answers }).phone, { name: () => Promise.reject(new Error("no network")) });
    await all(broken);
    expect(broken.said).toEqual(["no address ±8 @1", "end @1"]);
  });

  it("says nothing any more to somebody who left", async () => {
    const { phone, stopped } = phoneWith({ answers: [[2, () => fix()]] });
    const l = look(phone);
    await vi.advanceTimersByTimeAsync(1000);
    l.stop.abort();
    expect(stopped).toHaveBeenCalled();
    await all(l);
    expect(l.said).toEqual(["end @1"]);
  });
});

describe("the look after that", () => {
  const before = (o: Parameters<typeof fix>[0], place = "home"): Where => ({ ...fix(o), place });

  it("doesn't ask for the address again when nobody moved", async () => {
    const name = vi.fn(async () => "another door");
    const l = look(phoneWith({ answers: [[2, () => fix({ north: 6, accuracy: 7 })]] }).phone, { before: before({ age: 60 }), name });
    await all(l);
    expect(l.said).toEqual(["home ±5 @2", "end @2"]);
    expect(name).not.toHaveBeenCalled();
    // Seen again just now.
    expect((l.states.at(-1) as { where: Where }).where.at).toBe(Date.parse("2026-12-25T20:00:02Z"));
  });

  it("follows somebody who walked to the next site", async () => {
    const l = look(phoneWith({ answers: [[2, () => fix({ north: 400, accuracy: 7 })]] }).phone, { before: before({ age: 60 }) });
    await all(l);
    expect(l.said).toEqual(["house 400 ±7 @2", "end @2"]);
  });

  it("asks again for an address that was missing", async () => {
    const l = look(phoneWith({ answers: [[2, () => fix({ accuracy: 7 })]] }).phone, { before: before({ age: 60 }, ""), name: async () => "home" });
    await all(l);
    expect(l.said).toEqual(["home ±5 @2", "end @2"]);
  });

  it("no photo carries a place from long ago", async () => {
    const nothing = { answers: [[1, () => null]] as [number, () => null][] };
    const lately = look(phoneWith(nothing).phone, { before: before({ age: 200 }) });
    await all(lately);
    expect(lately.said).toEqual(["home ±5 @1", "end @1"]);
    const old = look(phoneWith(nothing).phone, { before: before({ age: 301 }) });
    await all(old);
    expect(old.said).toEqual(["none @1", "end @1"]);
  });
});

describe("the address of a place", () => {
  // As a phone answers for 25.0330, 121.5654.
  const taipei: AndroidAddress = { adminArea: "臺北市", subAdminArea: "信義區", locality: "西村里", subLocality: null, thoroughfare: "松智路", subThoroughfare: "19", featureName: "19", lines: ["110台灣臺北市信義區西村里松智路19號"] };
  const inEnglish: AndroidAddress = { ...taipei, adminArea: "Taipei City", subAdminArea: "Xinyi District", locality: "Xicun Village", thoroughfare: "Songzhi Road", lines: ["No. 19, Songzhi Rd, Xinyi District, Taipei City, Taiwan 110"] };
  const shenzhen: AndroidAddress = { adminArea: "广东省", subAdminArea: null, locality: "深圳市", subLocality: "南山区", thoroughfare: "科苑路", subThoroughfare: "15号", featureName: "15号", lines: ["广东省深圳市南山区科苑路15号"] };
  const california: AndroidAddress = { adminArea: "California", subAdminArea: "Santa Clara County", locality: "Mountain View", subLocality: null, thoroughfare: "Amphitheatre Parkway", subThoroughfare: "1600", featureName: "1600", lines: ["1600 Amphitheatre Pkwy, Mountain View, CA 94043, USA"] };

  it("reads what Android says", () => {
    // The district was missing: it is in the field for counties.
    expect(placeName(fromAndroid(taipei), "zh-Hant")).toBe("臺北市信義區西村里松智路19號");
    expect(placeName(fromAndroid(inEnglish), "en")).toBe("19 Songzhi Road, Xinyi District, Taipei City");
    expect(placeName(fromAndroid(shenzhen), "zh-Hans")).toBe("广东省深圳市南山区科苑路15号");
    expect(placeName(fromAndroid(california), "en")).toBe("1600 Amphitheatre Parkway, Mountain View, California");
    expect(placeName(fromAndroid({ adminArea: "Berlin", subAdminArea: null, locality: "Berlin", subLocality: "Mitte", thoroughfare: "Unter den Linden", subThoroughfare: "5", featureName: "5", lines: ["Unter den Linden 5, 10117 Berlin"] }), "en")).toBe("5 Unter den Linden, Berlin");
    // Services with nothing but the whole line.
    const line: AndroidAddress = { adminArea: null, subAdminArea: null, locality: null, subLocality: null, thoroughfare: null, subThoroughfare: null, featureName: null, lines: ["Somewhere 5", "Nowhere"] };
    expect(placeName(fromAndroid(line), "en")).toBe("Somewhere 5, Nowhere");
  });

  it("names no house that is only a guess", () => {
    const at = (a: AndroidAddress, accuracy: number | null, lang: "zh-Hant" | "zh-Hans" | "en" = "zh-Hant") => placeName(certain(fromAndroid(a), accuracy), lang);
    expect([12, 120, 800, 2000, null].map((m) => at(taipei, m))).toEqual(["臺北市信義區西村里松智路19號", "臺北市信義區西村里松智路", "臺北市信義區", "臺北市信義區", "臺北市信義區"]);
    expect([120, 800, 2000].map((m) => at(shenzhen, m, "zh-Hans"))).toEqual(["广东省深圳市南山区科苑路", "广东省深圳市南山区", "广东省深圳市"]);
    expect([120, 800, 2000].map((m) => at(california, m, "en"))).toEqual(["Amphitheatre Parkway, Mountain View, California", "Mountain View, California", "Santa Clara County, California"]);
    expect(at(inEnglish, 2000, "en")).toBe("Xinyi District, Taipei City");
  });

  it("says how rough a place is", () => {
    expect([isRough({ accuracy: 200 }), isRough({ accuracy: 201 }), isRough({ accuracy: null })]).toEqual([false, true, true]);
    expect([kilometres({ accuracy: 240 }), kilometres({ accuracy: 500 }), kilometres({ accuracy: 960 }), kilometres({ accuracy: 2000 })]).toEqual(["0.3", "0.5", "1", "2"]);
  });
});
