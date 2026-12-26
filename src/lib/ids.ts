export { newId } from "@freedomscan/core";

/** Short random id for transient UI objects (capture pages, toasts). */
export function shortId(): string {
  return Math.random().toString(36).slice(2, 10);
}
