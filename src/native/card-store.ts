/**
 * "My data cards" (§8.14) in the app's own folder. They stay on this phone: not part of the library, so
 * they are not in a backup to a drive and not in the text beside a PDF, never synced, and the system's backup
 * is off for the whole app (`allowBackup` in app.json).
 */
import type { CardKey } from "@freedomscan/core";
import type { ProfileCard } from "@freedomscan/schema";
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { inOrder, parseCards } from "@freedomscan/core/cards";
import { readSmall, writeSmall } from "./small-files.ts";

const file = () => new File(Paths.document, "cards", "cards.json");

let cards: readonly ProfileCard[] = [];
let state: "new" | "read" | "unreadable" = "new";
const listeners = new Set<() => void>();

function load(): void {
  if (state !== "new") return;
  try {
    cards = inOrder(parseCards(readSmall(file())));
    state = "read";
  } catch {
    // It is there and cannot be read now: nothing may be written over it.
    state = "unreadable";
  }
}

/** Throws when it cannot be kept: a value that is gone tomorrow must not look like one that was saved. */
function set(next: readonly ProfileCard[]): void {
  if (state === "unreadable") {
    state = "new";
    load();
    if ((state as string) === "unreadable") throw new Error("The data cards cannot be read");
  }
  const sorted = inOrder(next);
  writeSmall(file(), JSON.stringify({ v: 1, cards: sorted }));
  cards = sorted;
  for (const fn of listeners) fn();
}

export function listCards(): readonly ProfileCard[] {
  load();
  return cards;
}

export function saveCard(card: ProfileCard): void {
  load();
  set([...cards.filter((c) => c.id !== card.id), card]);
}

export function deleteCard(id: string): void {
  load();
  set(cards.filter((c) => c.id !== id));
}

/** What was typed into a form and is to be looked at on the screen of the card. In memory only: such values don't belong into a route. */
let typed: Readonly<Partial<Record<CardKey, string>>> = {};
export const typedOnForm = (): typeof typed => typed;
export function handTyped(values: typeof typed): void {
  typed = values;
}

export function useCards(): readonly ProfileCard[] {
  load();
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => cards,
  );
}
