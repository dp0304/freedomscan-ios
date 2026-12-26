import { qrText } from "@freedomscan/studio/compose";
import { describe, expect, it } from "vitest";
import { readCode } from "../src/lib/codes/content.ts";
import { contentOf, eanDigit, FIELDS, MAKE_KINDS, neighbour, problem, valuesFrom, type MakeKind, type MakeValues } from "../src/lib/codes/make.ts";

const said = (kind: MakeKind, v: MakeValues): string => {
  const c = contentOf(kind, v);
  if (!c) throw new Error("incomplete");
  return c.type === "qr" ? qrText(c.data) : c.data.type === "ean13" ? c.data.digits : c.data.text;
};

describe("codes to make", () => {
  it("says what the scanner reads back", () => {
    const cases: [MakeKind, MakeValues][] = [
      ["url", { url: "https://example.com/menu?table=4" }],
      ["wifi", { ssid: "Café; 2F", password: 'a:b"c\\d', hidden: true }],
      ["wifi", { ssid: "Lobby" }],
      ["contact", { name: "王小明", phone: "+886912345678", email: "ming@example.com", company: "樣本公司", title: "工程師", address: "樣本市樣本路 1 號, 2 樓", url: "https://example.com", note: "第一行\n第二行" }],
      ["phone", { phone: "+886912345678" }],
      ["sms", { phone: "0912345678", text: "訂位 4 人" }],
      ["email", { to: "hello@example.com", subject: "詢價 & 交期", body: "您好：\n請報價" }],
      ["place", { at: "25.03396, 121.56447", label: "樣本大樓" }],
      ["event", { title: "聖誕聚餐", day: "2026-12-24", clock: "19:00", endClock: "21:30", place: "樣本餐廳" }],
      ["event", { title: "年假", allDay: true, day: "2027-02-05", endDay: "2027-02-10" }],
      ["text", { text: "明天下午三點開會" }],
    ];
    for (const [kind, values] of cases) {
      const text = said(kind, values);
      const back = valuesFrom(readCode(text, "qr"), text);
      expect(back.kind, text).toBe(kind);
      expect(back.values, text).toEqual(values);
    }
  });

  it("completes and checks product numbers", () => {
    expect(eanDigit("471008843233")).toBe(9);
    expect(contentOf("barcode", { code: "471008843233" })).toEqual({ type: "barcode", title: "", data: { type: "ean13", digits: "4710088432339" } });
    const field = FIELDS.barcode[0]!;
    expect(problem("barcode", field, { code: "4710088432330" })).toEqual({ key: "cd.e.ean", params: { digit: "9" } });
    expect(contentOf("barcode", { code: "A-1024", title: "倉庫 3" })).toEqual({ type: "barcode", title: "倉庫 3", data: { type: "code128", text: "A-1024" } });
    expect(problem("barcode", field, { code: "中文" })?.key).toBe("cd.e.code");
  });

  it("waits for what is missing and says what is wrong", () => {
    for (const kind of MAKE_KINDS) expect(contentOf(kind, {}), kind).toBeNull();
    expect(problem("url", FIELDS.url[0]!, { url: "hello world" })?.key).toBe("cd.e.url");
    expect(problem("url", FIELDS.url[0]!, { url: "example.com/a" })).toBeNull();
    expect(problem("email", FIELDS.email[0]!, { to: "me@home" })?.key).toBe("cd.e.email");
    expect(contentOf("event", { title: "x", day: "2026-12-24", clock: "19:00", endClock: "18:00" })).toBeNull();
    expect(contentOf("event", { title: "x", day: "2026-12-24", clock: "1900" })).toMatchObject({ data: { start: "2026-12-24T19:00" } });
  });

  it("finds a second colour for every first one", () => {
    for (const c of ["#101828", "#1D4ED8", "#0F766E", "#9F1239", "#000000", "#FFFFFF"]) expect(neighbour(c)).toMatch(/^#[0-9A-F]{6}$/);
    expect(neighbour("#1D4ED8")).not.toBe("#1D4ED8");
  });
});
