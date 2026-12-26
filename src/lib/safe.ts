/**
 * A step that goes wrong must not cost the page: the scan goes on with what it had before the step.
 * For work on pictures and for files written beside a document, not for things that cannot fail.
 */
export function withFallback<T>(step: string, fn: () => T, fallback: () => T): T {
  try {
    return fn();
  } catch (e) {
    console.warn(`${step}:`, e);
    return fallback();
  }
}
