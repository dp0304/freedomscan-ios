/** Which of the phone's voices reads a text aloud. */
export interface Voice {
  identifier: string;
  language: string;
  quality?: string;
}

/** Android's engines also call Mandarin "cmn" and Cantonese "yue". */
const plain = (language: string): string => language.replace("_", "-").replace(/^cmn/i, "zh").replace(/^yue(?:-HK)?/i, "zh-HK").toLowerCase();

/**
 * The best one for a language: the right country first, then any; undefined without one. Some voices only send the text to a
 * server and play what comes back: Android lists them among its own, with "network" in their names. Those never read anything.
 */
export function voiceIn<V extends Voice>(all: readonly V[], language: string): V | undefined {
  const wanted = plain(language);
  const own = all.filter((v) => plain(v.language).split("-")[0] === wanted.split("-")[0] && !/network/i.test(v.identifier));
  const rank = (v: V): number => (plain(v.language) === wanted ? 0 : 2) + (v.quality === "Enhanced" ? 0 : 1);
  return own.sort((a, b) => rank(a) - rank(b))[0];
}
