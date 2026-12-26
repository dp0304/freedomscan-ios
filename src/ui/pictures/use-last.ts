/** What was there last: a sheet slides out with its content in it, not as an empty card. */
import { useRef } from "react";

export function useLast<T>(value: T | null): T | null {
  const last = useRef(value);
  if (value !== null) last.current = value;
  return value ?? last.current;
}
