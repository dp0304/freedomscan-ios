/** Getting out of several screens at once: they go off the stack together, whatever lies below stays. */
import type { NavigationState } from "expo-router";

const CAPTURE = new Set(["camera", "review", "crop", "import", "onboarding"]);

/** `useNavigation()` of a screen in the root stack. */
interface Stack {
  getState(): NavigationState | undefined;
  /** Typed by route names the router generates; the state below is built from the stack's own. */
  reset(state: never): void;
}

/** `docId`: open this document; null: back to where the capture was started. */
export function leaveCapture(navigation: Stack, docId: string | null): void {
  const state = navigation.getState();
  if (!state) return;
  const routes: { name: string; params?: object }[] = state.routes.filter((r) => !CAPTURE.has(r.name));
  if (routes.length === 0) routes.push({ name: "index" });
  if (docId) routes.push({ name: "document/[id]", params: { id: docId } });
  navigation.reset({ ...state, routes, index: routes.length - 1 } as never);
}

/** After a document went into the trash: none of its screens stays, whatever it was opened from comes back. */
export function leaveDocument(navigation: Stack, docId: string): void {
  const state = navigation.getState();
  if (!state) return;
  const routes: { name: string; params?: object }[] = state.routes.filter((r) => !(/^doc(ument)?\//.test(r.name) && (r.params as { id?: string } | undefined)?.id === docId));
  if (routes.length === 0) routes.push({ name: "index" });
  navigation.reset({ ...state, routes, index: routes.length - 1 } as never);
}
