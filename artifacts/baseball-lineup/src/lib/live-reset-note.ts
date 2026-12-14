/**
 * What the court display says when the copy of the game on this device was dropped because of another device
 * (lib/live-sync-engine.ts). It says so when something done here was lost with it.
 */
export function resetNote(info: { unsent: boolean; started?: boolean }): string {
  if (info.started) return "This game was already started on another device. Your change here wasn't saved.";
  return info.unsent
    ? "This game was reset on another device. Changes made here since weren't saved."
    : "This game was reset on another device.";
}
