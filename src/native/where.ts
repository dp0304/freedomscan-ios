/** Where the phone is, only after its owner turned it on; the address comes from the phone's own service. */
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { networkAllowed } from "../lib/onboarding.ts";
import { pageLang } from "../lib/pictures/lang.ts";
import { certain, placeName, type PhoneAddress } from "../lib/pictures/place.ts";
import { findPlace, metres, type Fix, type Where, type WhereState } from "../lib/pictures/position.ts";
import { useApp } from "../state/app.tsx";
import { phone } from "./position.ts";

const OFF: WhereState = { state: "off", where: null };
/** The next look: people walk on, and every photo is to carry its own place. Without any yet it goes straight on. */
const AGAIN = 60_000;
const AT_ONCE = 2000;

/** The position while `on`; asks for the permission the first time. `looking`: something better may still come. */
export function useWhere(on: boolean): WhereState & { looking: boolean } {
  const { locale, settings } = useApp();
  // Looking up an address may ask the network.
  const online = networkAllowed(settings.onboarding);
  const [out, setOut] = useState<WhereState>(OFF);
  const [looking, setLooking] = useState(false);
  useEffect(() => {
    if (!on) return setOut(OFF);
    const lang = pageLang(locale);
    let search: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let before: Where | null = null;
    let known: { at: Fix; address: PhoneAddress } | null = null;
    const name = async (f: Fix): Promise<string> => {
      if (!online) return "";
      if (!known || metres(known.at, f) > 20) {
        const address = await phone.address(f, lang);
        known = address && { at: f, address };
      }
      return known ? placeName(certain(known.address, f.accuracy), lang) : "";
    };
    const look = async (ask: boolean) => {
      clearTimeout(timer);
      search?.abort();
      const mine = new AbortController();
      search = mine;
      let state: WhereState["state"] = "finding";
      const say = (s: WhereState) => {
        state = s.state;
        before = s.where;
        setOut(s);
      };
      setLooking(true);
      await findPlace(phone, { ask, before, name, signal: mine.signal, say }).catch(() => mine.signal.aborted || say({ state: "none", where: null }));
      if (mine.signal.aborted) return;
      setLooking(false);
      timer = setTimeout(() => AppState.currentState === "active" && void look(false), (state as WhereState["state"]) === "none" ? AT_ONCE : AGAIN);
    };
    setOut({ state: "finding", where: null });
    void look(true);
    // Back from the settings, or from anywhere else. The question for the permission is asked once: its own window comes and goes here, too.
    const back = AppState.addEventListener("change", (s) => s === "active" && void look(false));
    return () => {
      search?.abort();
      clearTimeout(timer);
      back.remove();
    };
  }, [on, online, locale]);
  return { ...out, looking };
}
