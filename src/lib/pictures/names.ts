/** A title as a file name: nothing a file system or another app stumbles over, never empty. */
export function fileName(title: string, most = 80): string {
  const clean = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  // By characters, not code units: an emoji is not cut in half.
  return [...clean].slice(0, most).join("").trim() || "picture";
}
