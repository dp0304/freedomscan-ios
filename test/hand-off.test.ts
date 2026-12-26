/** A request for another app: what lies in its files is this request's, however late that app reads them. */
import type { AiImage } from "@freedomscan/ai";
import { expect, it, vi } from "vitest";
import { Disk, phone } from "./helpers/expo-files.ts";

const asked = vi.hoisted(() => [] as { files: { uri: string; name: string }[] }[]);
vi.mock("expo-file-system", () => import("./helpers/expo-files.ts"));
vi.mock("../src/native/deliver.ts", () => ({ MIME: { txt: "text/plain" } }));
vi.mock("../src/ui/ai-consent.tsx", () => ({ askToSend: async (q: (typeof asked)[number]) => asked.push(q) > 0 }));
const { handOff } = await import("../src/native/hand-off.ts");

it("does not put the pages of the next document into the files of the last one", async () => {
  phone.disk = new Disk();
  const picture = (what: string): AiImage => ({ mime: "image/jpeg", base64: Buffer.from(what).toString("base64"), width: 100, height: 140 });
  for (const what of ["exercise", "passport"]) await handOff("solve", { images: [picture(what)] } as never, { locale: "en", edition: "international", never: true } as never);
  const [first, second] = asked.map((q) => q.files[0]!);
  const read = (uri: string) => new TextDecoder().decode(phone.disk.files.get(decodeURIComponent(uri.replace(/^file:\/\//, ""))));
  expect([first!.name, second!.name]).toEqual(["page-1.jpg", "page-1.jpg"]);
  expect(read(first!.uri)).toBe("exercise");
  expect(read(second!.uri)).toBe("passport");
});

it("keeps a paper with personal data from every AI, whichever way it would go there, when the settings say so", async () => {
  const paper = { pages: [{ page: 1, text: "Kontoauszug" }], sources: [{ documentId: "d1", title: "Kontoauszug", sensitive: true }] };
  const before = asked.length;
  await expect(handOff("summarize", paper as never, { locale: "en", edition: "international", never: true } as never)).rejects.toMatchObject({ name: "SensitiveDeviceOnlyError" });
  expect(asked).toHaveLength(before);
  // Without that setting it is asked, as ever.
  await handOff("summarize", paper as never, { locale: "en", edition: "international", never: false } as never);
  expect(asked).toHaveLength(before + 1);
});
