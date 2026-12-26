/** How long a message stays on the screen: until it has been noticed and read, at least the four seconds of the design. */
import { motion } from "@freedomscan/ui/tokens";

const LONGEST = 10_000;
/** Characters that are a word of their own take longer to read than letters. */
const HAN_AND_KANA = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g;

/** About five characters, or three English words, a second; one more second to notice it, and two to decide about a button. */
export function toastTime(text: string, hasAction = false): number {
  const han = text.match(HAN_AND_KANA)?.length ?? 0;
  const reading = 1000 + han * 200 + (text.length - han) * 55 + (hasAction ? 2000 : 0);
  return Math.min(LONGEST, Math.max(motion.toastMs, reading));
}
