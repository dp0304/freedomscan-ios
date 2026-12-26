/** How hard a password is to guess, in three steps for people. */
export type Strength = "weak" | "fair" | "strong";

/** Shorter ones are not taken: they are found in seconds. */
export const SHORTEST = 4;

const COMMON = ["password", "passw0rd", "qwerty", "asdf", "zxcv", "letmein", "iloveyou", "welcome", "admin", "abc123", "1q2w3e", "5201314", "woaini"];

/** Guesses in bits: what kinds of characters, how many of them, without the ones that follow from the last. */
export function guessBits(password: string): number {
  let text = password.toLowerCase();
  // A well-known word is one guess among a few thousand, wherever it stands.
  let bits = 0;
  for (const w of COMMON)
    if (text.includes(w)) {
      text = text.replace(w, "");
      bits += 10;
    }
  const kinds = (/[a-z]/.test(password) ? 26 : 0) + (/[A-Z]/.test(password) ? 26 : 0) + (/\d/.test(password) ? 10 : 0) + (/[^\p{L}\d]/u.test(password) ? 30 : 0) + (/[^\x00-\x7f]/.test(password) ? 2000 : 0);
  const chars = [...text];
  const free = chars.filter((ch, i) => {
    const step = i === 0 ? 99 : Math.abs(ch.codePointAt(0)! - chars[i - 1]!.codePointAt(0)!);
    return step > 1;
  }).length;
  return bits + free * Math.log2(Math.max(2, kinds)) + (chars.length - free);
}

/** Digits alone never count as strong: files are tried a million times a second. */
export function strengthOf(password: string): Strength {
  const bits = guessBits(password);
  if (bits < 40) return "weak";
  return bits < 62 || /^\d+$/.test(password) ? "fair" : "strong";
}
