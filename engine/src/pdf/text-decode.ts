/** Text files as people have them: UTF-8 mostly, but old Chinese and Japanese ones come in their own codings. */

/** Letters that are in every text of a language and next to never in one that was decoded wrongly. */
const USUAL: Record<string, string> = {
  gb18030: "的一是不了在人有我他这个们中来上大为和国地到以说时要就出会可也你对生能而子那得于着下自之年",
  big5: "的一是不了在人有我他這個們中來上大為和國地到以說時要就出會可也你對生能而子那得於著下自之年",
  shift_jis: "のにはをたがでてとしれさいるかなもこうっん",
  "euc-kr": "이다는의에을를가은하고로한지도",
};

export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8.
  }
  let best = "";
  let top = -Infinity;
  for (const [coding, letters] of Object.entries(USUAL)) {
    let s: string;
    try {
      s = new TextDecoder(coding).decode(bytes);
    } catch {
      continue;
    }
    let score = 0;
    for (const c of s.slice(0, 4000)) {
      if (letters.includes(c)) score += 1;
      else if (c === "\ufffd") score -= 3;
    }
    if (score > top) [top, best] = [score, s];
  }
  return top > 0 ? best : new TextDecoder("windows-1252").decode(bytes);
}
