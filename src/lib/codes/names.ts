/** Names of people for address books, which keep the family name apart. */
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const DOUBLE = /^(?:歐陽|欧阳|司馬|司马|上官|諸葛|诸葛|東方|东方|皇甫|尉遲|尉迟|公孫|公孙|令狐|司徒|端木|夏侯|張簡|张简|范姜)/;

export function nameParts(name: string): [family: string, given: string] {
  const words = name.trim().split(/\s+/);
  if (!CJK.test(name)) return words.length < 2 ? ["", name.trim()] : [words[words.length - 1]!, words.slice(0, -1).join(" ")];
  // A gap says where the family name ends, unless every letter stands apart ("王 小 明").
  if (words.length === 2) return [words[0]!, words[1]!];
  const s = words.join("");
  if (s.length < 2 || s.length > 4) return ["", name.trim()];
  // Four letters are two and two, in Chinese with both families' names as in Japanese.
  const n = s.length === 4 || (s.length === 3 && DOUBLE.test(s)) ? 2 : 1;
  return [s.slice(0, n), s.slice(n)];
}

/** For Android's "new contact": it cuts "王小明" into three names, but "王 小明" into two, and shows it without the gap. */
export function nameToSave(c: { name: string; familyName?: string; givenName?: string; company?: string }): string {
  if (!CJK.test(c.name) || c.name === c.company) return c.name;
  const known = c.familyName && c.givenName && CJK.test(c.familyName + c.givenName) && c.name.replace(/\s+/g, "") === c.familyName + c.givenName;
  const [family, given] = known ? [c.familyName!, c.givenName!] : nameParts(c.name);
  return family && given ? `${family} ${given}` : c.name;
}
