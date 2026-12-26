import { qrText } from "@freedomscan/studio/compose";
import { describe, expect, it } from "vitest";
import { inspectAddress } from "../src/lib/codes/address.ts";
import { emvSum, joinCodes, lineOf, readCode, wantsHalf } from "../src/lib/codes/content.ts";
import { withCode, type CodeRecord } from "../src/lib/codes/history.ts";
import { nameParts, nameToSave } from "../src/lib/codes/names.ts";
import { calendarMs, instant } from "../src/lib/codes/when.ts";

describe("names for the address book", () => {
  it("keeps the family name apart", () => {
    const cut = (n: string) => nameParts(n).join("|");
    expect(["王小明", "歐陽修", "歐陽小明", "陳李美玉", "田中太郎", "王明", "王 小 明", "林　範例", "佐藤 ひかり", "김민수", "樣本科技股份"].map(cut)).toEqual(["王|小明", "歐陽|修", "歐陽|小明", "陳李|美玉", "田中|太郎", "王|明", "王|小明", "林|範例", "佐藤|ひかり", "김|민수", "|樣本科技股份"]);
    expect(["Alex Specimen", "Maria del Mar Vidal", "Cher"].map(cut)).toEqual(["Specimen|Alex", "Vidal|Maria del Mar", "|Cher"]);
  });
  it("writes a Chinese name so that the phone cuts it once", () => {
    expect(nameToSave({ name: "王小明" })).toBe("王 小明");
    expect(nameToSave({ name: "范姜小明", familyName: "范姜", givenName: "小明" })).toBe("范姜 小明");
    expect(nameToSave({ name: "Alex Specimen", familyName: "Specimen", givenName: "Alex" })).toBe("Alex Specimen");
    expect(nameToSave({ name: "樣本公司", company: "樣本公司" })).toBe("樣本公司");
  });
});

describe("what a code says", () => {
  it("reads back everything the app itself can write", () => {
    expect(readCode(qrText({ type: "wifi", ssid: 'Café; "5G"', password: "a\\b:c,d;e", hidden: true }))).toEqual({ kind: "wifi", ssid: 'Café; "5G"', password: "a\\b:c,d;e", security: "WPA", hidden: true });
    expect(readCode(qrText({ type: "wifi", ssid: "Free" }))).toEqual({ kind: "wifi", ssid: "Free", security: "nopass", hidden: false });
    expect(readCode(qrText({ type: "contact", name: "林予安", familyName: "林", givenName: "予安", company: "晨光設計, 台北", title: "設計師", phone: "+886 912-345-678", email: "a@example.com", address: "信義路五段7號", url: "https://example.com", note: "第一行\n第二行" }))).toEqual({
      kind: "contact", name: "林予安", familyName: "林", givenName: "予安", company: "晨光設計, 台北", title: "設計師", phones: ["+886912345678"], emails: ["a@example.com"], address: "信義路五段7號", url: "https://example.com", note: "第一行\n第二行",
    });
    expect(readCode(qrText({ type: "email", to: "a@example.com", subject: "你好 & hi", body: "x=1" }))).toEqual({ kind: "email", to: "a@example.com", subject: "你好 & hi", body: "x=1" });
    expect(readCode(qrText({ type: "sms", phone: "0912 345 678", text: "到了: 請開門" }))).toEqual({ kind: "sms", number: "0912345678", body: "到了: 請開門" });
    expect(readCode(qrText({ type: "phone", phone: "+1 (555) 010-0199" }))).toEqual({ kind: "phone", number: "+15550100199" });
    expect(readCode(qrText({ type: "location", lat: 25.0339, lon: 121.5645, label: "101 大樓" }))).toEqual({ kind: "place", lat: 25.0339, lon: 121.5645, label: "101 大樓" });
    expect(readCode(qrText({ type: "url", url: "example.com/a?b=1" }))).toEqual({ kind: "url", url: "https://example.com/a?b=1" });
    expect(readCode(qrText({ type: "event", title: "聚餐; 年終", start: "2026-12-24T19:00", end: "2026-12-24T21:30", place: "中山北路, 台北" }))).toEqual({ kind: "event", title: "聚餐; 年終", start: "2026-12-24T19:00", end: "2026-12-24T21:30", allDay: false, place: "中山北路, 台北" });
  });
  it("reads cards of other makers: folded, grouped, quoted-printable, MECARD", () => {
    const old = "BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=E6=9E=97;=E4=\r\n=BA=88=E5=AE=89;;;\r\nTEL;CELL:0912345678\r\nTEL;WORK:02-2345-6789\r\nitem1.EMAIL;type=INTERNET:a@example.com\r\nADR;WORK:;;1 Main St;Springfield;IL;62701;USA\r\nEND:VCARD";
    expect(readCode(old)).toMatchObject({ kind: "contact", name: "林予安", phones: ["0912345678", "02-2345-6789"], emails: ["a@example.com"], address: "1 Main St, Springfield, IL, 62701, USA" });
    expect(readCode("MECARD:N:Lin,Ian;TEL:0912345678;EMAIL:i@example.com;NOTE:a\\;b;;")).toMatchObject({ kind: "contact", name: "Ian Lin", phones: ["0912345678"], note: "a;b" });
  });
  it("whole days in calendars end on their last day", () => {
    const vevent = (end: string) => `BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:旅行\nDTSTART;VALUE=DATE:20270101\nDTEND;VALUE=DATE:${end}\nEND:VEVENT\nEND:VCALENDAR`;
    expect(readCode(vevent("20270104"))).toMatchObject({ start: "2027-01-01", end: "2027-01-03", allDay: true });
    expect(readCode(vevent("20270102"))).not.toHaveProperty("end");
    expect(instant("20261224T190000", "Asia/Taipei")).toBe("2026-12-24T11:00:00.000Z");
    expect(instant("20261224T110000Z")).toBe("2026-12-24T11:00:00.000Z");
    expect(instant("20261324")).toBeUndefined();
    expect(calendarMs("2026-12-24")).toBe(Date.UTC(2026, 11, 24));
  });
  it("payment codes say who gets how much, and only when the checksum is right", () => {
    const body = "00020101021126320009SG.PAYNOW010120210123456789A520400005303702540512.505802SG5909Test Shop6009Singapore6304";
    expect(readCode(body + emvSum(body))).toEqual({ kind: "pay", system: "emv", to: "Test Shop, Singapore", amount: "12.50", currency: "SGD" });
    expect(readCode(`${body}0000`).kind).toBe("text");
    // The example of the standard.
    expect(emvSum("123456789")).toBe("29B1");
    expect(readCode("BCD\n002\n1\nSCT\nBFSWDE33BER\nWikimedia\nDE33 1002 0500 0001 1947 00\nEUR10.5\n\n\nSpende")).toEqual({ kind: "pay", system: "sepa", to: "Wikimedia", account: "DE33100205000001194700", amount: "10.5", currency: "EUR", note: "Spende" });
    expect(readCode("TWQRP://%E6%B8%AC%E8%A9%A6%E5%95%86%E5%BA%97/158/01/V1?D1=12000&D10=901")).toMatchObject({ kind: "pay", system: "taiwanpay", to: "測試商店", amount: "120" });
    expect(readCode("upi://pay?pa=shop@bank&pn=Test%20Shop&am=50.00&cu=INR")).toMatchObject({ kind: "pay", system: "upi", to: "Test Shop", amount: "50.00" });
    expect(readCode("https://qr.alipay.com/fkx00000")).toMatchObject({ kind: "pay", system: "alipay" });
  });
  it("Taiwan's e-invoice is one thing in two codes", () => {
    // Made up: 77 fixed characters, then goods.
    const left = `AB12345678115122312340000005F0000006400000000${"24536806"}${"A".repeat(24)}:**********:2:3:1:紅茶:1:30:便當:1:70`;
    const right = "**:提袋:1:2";
    const seen = joinCodes([{ text: right, type: "qr" as const }, { text: left, type: "qr" as const }]);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.content).toMatchObject({ kind: "invoice", invoice: { number: "AB12345678", date: "2026-12-23", amount: 100, sellerTaxId: "24536806" } });
    expect((seen[0]?.content as { invoice: { items: unknown[] } }).invoice.items).toHaveLength(3);
    expect([seen[0]?.more, wantsHalf(left), wantsHalf(right)]).toEqual([right, true, false]);
  });
  it("the right-hand code of an e-invoice says that it is only half of one", () => {
    expect(readCode("**:提袋:1:2")).toEqual({ kind: "invoice", invoice: { format: "tw_einvoice", items: [{ name: "提袋", quantity: 1, unitPrice: 2 }] }, half: true });
    expect(readCode(`**${" ".repeat(40)}`)).toEqual({ kind: "invoice", invoice: { format: "tw_einvoice", items: [] }, half: true });
    expect(readCode("**Bold** words")).toMatchObject({ kind: "text" });
    expect(joinCodes([{ text: "**:提袋:1:2", type: "qr" as const }])).toHaveLength(1);
  });
  it("several e-invoices in view: each gets the code beside it", () => {
    const invoice = (no: string, goods: string) => `${no}115122312340000005F0000006400000000${"24536806"}${"A".repeat(24)}:**********:2:2:1:${goods}`;
    const box = (x: number, y: number) => [{ x, y }, { x: x + 100, y }, { x: x + 100, y: y + 100 }, { x, y: y + 100 }];
    const [a, b] = [invoice("AB12345678", "紅茶:1:30"), invoice("CD12345678", "咖啡:1:45")];
    const codes = [
      { text: "**:便當:1:70", type: "qr" as const, at: box(150, 400) },
      { text: a, type: "qr" as const, at: box(0, 0) },
      { text: b, type: "qr" as const, at: box(0, 405) },
      { text: "**:提袋:1:2", type: "qr" as const, at: box(150, 3) },
    ];
    const goods = (list: ReturnType<typeof joinCodes>) => list.map((c) => (c.content.kind === "invoice" ? [c.content.invoice.number, ...(c.content.invoice.items ?? []).map((i) => i.name)].join(" ") : c.content.kind));
    expect(goods(joinCodes(codes))).toEqual(["AB12345678 紅茶 提袋", "CD12345678 咖啡 便當"]);
    // Turned by 90 degrees, and the partner of the second out of view: it doesn't take the other one's goods.
    const turned = codes.slice(1).map((c) => ({ ...c, at: c.at.map((p) => ({ x: -p.y, y: p.x })) }));
    expect(goods(joinCodes(turned))).toEqual(["AB12345678 紅茶 提袋", "CD12345678 咖啡"]);
    // From a source that doesn't tell where they are, two invoices with one candidate each stay without a guess.
    expect(goods(joinCodes([{ text: a, type: "qr" as const }, { text: b, type: "qr" as const }, { text: "**:甲:1:2:乙:1:3:丙:1:4", type: "qr" as const }]))).toEqual(["AB12345678 紅茶", "CD12345678 咖啡"]);
  });
  it("goods and books, boarding passes, secrets", () => {
    expect(readCode("4710088412345", "ean13")).toEqual({ kind: "product", digits: "4710088412345", country: "TW" });
    expect(readCode("036000291452", "upc_a")).toMatchObject({ kind: "product", country: "US" });
    expect(readCode("9789861234564", "ean13")).toEqual({ kind: "book", isbn: "9789861234564" });
    expect(readCode("4710088412345", "qr")).toEqual({ kind: "text", text: "4710088412345" });
    const pass = `M1${"LIN/IANMR".padEnd(20)}EABC123 TPENRTBR 0198 358Y012A0025 100`;
    expect(readCode(pass, "aztec", { today: new Date(2026, 11, 23) })).toEqual({ kind: "boarding", name: "IAN LIN", flights: [{ from: "TPE", to: "NRT", flight: "BR 198", date: "2026-12-24", seat: "12A", booking: "ABC123" }] });
    expect(readCode("otpauth://totp/Example:a%40example.com?secret=ABC&issuer=Example")).toMatchObject({ kind: "otp", issuer: "Example", account: "a@example.com" });
  });
  it("text stays text, addresses without a scheme are links", () => {
    expect(readCode("3.5")).toEqual({ kind: "text", text: "3.5" });
    expect(readCode("e.g. this")).toEqual({ kind: "text", text: "e.g. this" });
    expect(readCode("www.example.org/a")).toEqual({ kind: "url", url: "https://www.example.org/a" });
    expect(readCode("a@example.com")).toEqual({ kind: "email", to: "a@example.com" });
    expect(readCode("lineapp://x/y")).toEqual({ kind: "app", link: "lineapp://x/y" });
    expect(readCode("  留言\n第二行 ")).toEqual({ kind: "text", text: "  留言\n第二行 " });
    expect(lineOf(readCode("https://www.example.com/"))).toBe("example.com");
  });
});

describe("where a link goes", () => {
  const w = (url: string) => inspectAddress(url).warnings;
  it("shows the part that somebody owns", () => {
    expect(inspectAddress("https://www.shop.example.com.tw/a/b?c=%E4%BD%A0")).toEqual({ url: "https://www.shop.example.com.tw/a/b?c=%E4%BD%A0", before: "www.shop.", site: "example.com.tw", after: "/a/b?c=你", warnings: [] });
    expect(inspectAddress("https://somebody.github.io/")).toMatchObject({ before: "", site: "somebody.github.io", after: "" });
    expect(inspectAddress("https://xn--fsqu00a.xn--0zwm56d/")).toMatchObject({ site: "例子.测试", warnings: [] });
    expect(inspectAddress("https://xn--mnchen-3ya.de")).toMatchObject({ site: "münchen.de", warnings: [] });
  });
  it("says what is wrong with it", () => {
    expect(w("http://example.com")).toEqual(["http"]);
    expect(w("https://192.168.1.4/a")).toEqual(["ip"]);
    expect(w("https://paypal.com@evil.example/")).toEqual(["userinfo"]);
    expect(w("https://www.paypal.com.account-check.xyz/login")).toContain("disguise");
    expect(w("https://apple.verify-id.top/")).toContain("disguise");
    expect(w("https://paypa1.com")).toEqual(["lookalike"]);
    expect(w("https://xn--pple-43d.com")).toEqual(["lookalike"]); // аpple with a Cyrillic а
    expect(w("https://paypal-security.com")).toEqual(["lookalike"]);
    expect(w("https://bit.ly/abc")).toEqual(["short"]);
    expect(w("https://example.com/update.apk?x=1")).toEqual(["program"]);
    expect(w("javascript:alert(1)")).toEqual(["blocked"]);
  });
  it("leaves honest addresses alone", () => {
    for (const u of ["https://www.paypal.com/tw", "https://play.google.com/store", "https://www.google.com.tw/maps", "https://etax.nat.gov.tw", "https://pineapple.com", "https://line.me/ti/p/abc", "https://www.gov.uk/visa", "https://amazon.co.jp/dp/1", "https://mail.google.com", "https://s3.amazonaws.com/x", "https://www.esunbank.com.tw", "https://m.facebook.com/a", "https://web.whatsapp.com"]) expect([u, w(u)]).toEqual([u, []]);
  });
});

describe("codes seen before", () => {
  it("keeps each once, the newest first, and no secrets", () => {
    const at = (n: number) => `2026-12-23T10:0${n}:00.000Z`;
    let list: CodeRecord[] = [];
    list = withCode(list, { at: at(1), type: "qr", text: "a" }, "1");
    list = withCode(list, { at: at(2), type: "qr", text: "b" }, "2");
    list = withCode(list, { at: at(3), type: "qr", text: "a" }, "3");
    list = withCode(list, { at: at(4), type: "qr", text: "otpauth://totp/x?secret=y" }, "4");
    expect(list.map((r) => [r.id, r.text, r.at])).toEqual([["1", "a", at(3)], ["2", "b", at(2)]]);
  });
});
