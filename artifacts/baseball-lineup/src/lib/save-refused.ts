/**
 * A save that waited on this device was refused by the server when it
 * finally went out: the coach no longer has access to that team (removed,
 * or their permission was lowered, while they had no connection). The save
 * is dropped, since trying again can't succeed, and the coach is told.
 */
export const SAVE_REFUSED_EVENT = "ll:save-refused";

export function announceSaveRefused(): void {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SAVE_REFUSED_EVENT));
  } catch {
    // no window (tests)
  }
}

/** What the coach is told. `teamName` as last known on this device. */
export function saveRefusedMessage(teamName: string | null | undefined): string {
  const team = teamName?.trim();
  return `These changes weren't saved. You no longer have access to ${team ? team : "this team"}.`;
}
