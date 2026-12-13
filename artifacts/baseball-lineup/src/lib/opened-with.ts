// A window that saves with the game's row version must send the version of the game its numbers were typed
// against: the game as it was when the window opened. The game page re-reads the game while a window is
// open (on focus, and on a timer); handing the open window the new version would let it save over a change
// made on another device without the server noticing.

/** What an open window holds on to. `null` while closed. */
export type Opened<T> = { value: T } | null;

/**
 * The next thing to hold: nothing while closed; while open, the first value seen and no later one.
 * (A window opened before the game has loaded takes the game when it arrives.)
 */
export function openedWith<T>(held: Opened<T>, open: boolean, now: T | null | undefined): Opened<T> {
  if (!open) return null;
  if (held) return held;
  return now == null ? null : { value: now };
}

export interface GameSeen {
  rowVersion?: number | null;
  status?: string | null;
  ourScore?: number | null;
  opponentScore?: number | null;
}

/**
 * What to tell a coach whose window was opened on a game that has since changed on another device.
 * `null` when it hasn't.
 */
export function changedSinceOpened(opened: GameSeen | null, now: GameSeen | null | undefined): string | null {
  if (!opened || !now) return null;
  if (opened.rowVersion == null || now.rowVersion == null || opened.rowVersion === now.rowVersion) return null;
  const final = now.status === "completed" && now.ourScore != null && now.opponentScore != null ? `: Final ${now.ourScore}–${now.opponentScore}` : "";
  return `This game was changed on another device${final}. Close and reopen to see it.`;
}
