/**
 * Which texts are broken into lines of about the same length. Chinese may break between any two characters, so a
 * sentence a little too long for its line left one character alone on the next: "可以多 / 選。". Broken evenly it
 * reads "首頁和相機會照你選 / 的準備好，可以多選。".
 */
const PARAGRAPH = 120;
/** Longer than any name of a tool, shorter than what a card of two lines cuts off. */
const NAME = 16;

export function evenLines(text: unknown, lines?: number): boolean {
  if (typeof text !== "string") return false;
  // Where text may be cut off, even lines would cut it off earlier: only those that surely fit.
  return text.length <= (lines === undefined || lines > 2 ? PARAGRAPH : NAME);
}

const HAN = "[\\u3040-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff]";
const HAS_HAN = new RegExp(HAN);
const LAST_TWO = new RegExp(`(${HAN})(${HAN}[)\\]\uFF09\u300D\u300F\u3011\u300B]?)$`);

/** Never broken in itself: "數字 13" in a row of such pieces goes to the next line as a whole, instead of "數 / 字 13". For the screen only. */
export const keepWhole = (text: string): string => [...text.replace(/ /g, "\u00a0")].join("\u2060");

/** An arrow doesn't end a line: "共計兩 → / 三年" becomes "共計 / 兩 → 三年". For the screen only. */
export const keepArrow = (text: string): string => text.replace(/ ([→←]) /g, "\u00a0$1\u00a0");

/** How much of a line a text takes, in Chinese characters: letters and digits are a good half as wide. */
const wide = (text: string): number => [...text].reduce((sum, ch) => sum + (/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(ch) ? 1 : 0.55), 0);

/**
 * How much larger than usual the type of a label may get before its longest word no longer fits into `width`: Android
 * breaks such a word anywhere, "Remove ha / ndwriting". Chinese has no long words; at most twice as large as usual.
 */
export function wordScale(label: string, size: number, width: number): number {
  const longest = Math.max(...label.split(/[\s\u00a0/-]+/).map((word) => (HAS_HAN.test(word) ? 0 : word.length)));
  return Math.min(2, Math.max(1, width / Math.max(1, longest * size * 0.55)));
}

/** A line in the narrowest card holds as much, with type of the usual size. A longer piece could not stay whole: it would be broken before its very last character. */
const PIECE = 10;
/** The same for the names of documents, with the largest type that is usual, too. */
const WORD = 8;

/**
 * The name of a file is often one long word. Android sees no place to break it and broke it before the last letter,
 * "tw-contract-service-prin / t": it may go on after a hyphen, an underline or a dot, but not inside a date or a sum.
 */
const jointed = (word: string): string => {
  const digit = (at: number): boolean => /\d/.test(word[at] ?? "");
  return word.length <= 12 ? word : word.replace(/[-_.]+(?=.)/g, (joint, at: number) => (at === 0 || (digit(at - 1) && digit(at + joint.length)) ? joint : `${joint}\u200b`));
};

/**
 * For the name of a document, which fills its first line to the full. It goes on to the second line with a whole word,
 * "2026-01-01 合約 / 晴天文化有限公司", and a word too long for that keeps at least its last two characters together:
 * "合約 遠山設計股份有限 / 公司". For the screen only, never for a name that is stored or compared.
 */
export const keepName = (name: string): string =>
  name
    .split(/( +)/)
    .map((word) => (HAS_HAN.test(word) && wide(word) <= WORD ? keepWhole(word) : jointed(word)))
    .join("")
    .replace(LAST_TWO, "$1\u2060$2");

/**
 * Chinese is broken after a comma or a full stop, and not inside a word: "掃描文件、證件、取 / 字、掃碼" becomes
 * "掃描文件、證件、 / 取字、掃碼". `room`: how many characters surely fit on a line with type of the usual size, `scale`: how
 * much larger the type is. What is longer between two commas may be broken anywhere, as before. For the screen only.
 */
export function byPhrase(text: string, room = PIECE, scale = 1): string {
  if (!HAS_HAN.test(text) || !/[、，。；：？！]./u.test(text)) return text;
  return (text.match(/[^、，。；：？！\n]*[、，。；：？！]*[」』）】”]*\n*/gu) ?? [])
    .map((piece) => (HAS_HAN.test(piece) && !piece.includes("\n") && wide(piece) * scale <= room ? keepWhole(piece) : piece))
    .join("");
}

/**
 * A question and what follows from it stand one below the other: "要永久刪除 41 份文件嗎？ / 刪除後無法復原。". Broken
 * evenly, the first line ended inside the question ("…份文件 / 嗎？刪除後…"). Three sentences and more are a paragraph.
 */
export function bySentence(text: string): string {
  const parts = text.match(/.+?(?:[。？！](?![」』）】”])|[.?!](?= +[A-Z“])|$)/g);
  return parts?.length === 2 && !text.includes("\n") ? parts.map((part) => part.trim()).join("\n") : text;
}
