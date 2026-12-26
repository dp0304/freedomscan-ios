/** The ID wallet's own lock: who gets to see the cards. */
export interface WalletGate {
  /** The lock is switched on in the settings. */
  lock: boolean;
  /** The phone has a PIN, a pattern, a finger or a face to ask for; null while that is not known. */
  screenLock: boolean | null;
  /** The phone said yes, and the app was not put away since. */
  opened: boolean;
}

/** Closed until everything is known. Without a lock on the phone (any more) nothing could be asked for: then the cards are not kept from their owner. */
export const walletShows = (g: WalletGate): boolean => !g.lock || g.opened || g.screenLock === false;
