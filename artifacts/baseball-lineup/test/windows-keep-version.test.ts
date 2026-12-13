// A window on the basketball game page that saves with the game's row version keeps the game it opened
// with, however many times the page re-reads the game while it is open (lib/opened-with.ts).
import assert from "node:assert/strict";
import { changedSinceOpened, openedWith, type Opened } from "../src/lib/opened-with.ts";

type Game = { rowVersion: number; status: string; ourScore: number | null; opponentScore: number | null };

// The server's rule for PATCH /games/:id with If-Match.
const server = { game: { rowVersion: 1, status: "scheduled", ourScore: null, opponentScore: null } as Game };
const patch = (ifMatch: number, data: Partial<Game>) => {
  if (ifMatch !== server.game.rowVersion) return 409;
  server.game = { ...server.game, ...data, rowVersion: server.game.rowVersion + 1 };
  return 200;
};
const reread = (): Game => ({ ...server.game });
const reset = () => (server.game = { rowVersion: 1, status: "scheduled", ourScore: null, opponentScore: null });

/** The page: every render, the window is handed what `openedWith` says. */
function page() {
  let held: Opened<Game> = null;
  let game: Game | undefined;
  let open = false;
  const render = () => { held = openedWith(held, open, game); };
  return {
    load() { game = reread(); render(); },
    open() { open = true; render(); },
    close() { open = false; render(); },
    /** What the window saves with. */
    window: () => held?.value ?? null,
    note: () => changedSinceOpened(held?.value ?? null, game),
  };
}

// The fault: Log the result open with 31-22 typed, another device logs 40-10, three timed re-reads, Save.
{
  reset();
  const p = page();
  p.load();
  p.open();
  assert.equal(p.window()?.rowVersion, 1);
  assert.equal(patch(1, { status: "completed", ourScore: 40, opponentScore: 10 }), 200, "the other device logs 40-10");
  for (let i = 0; i < 3; i++) p.load();
  assert.equal(p.window()?.rowVersion, 1, "the open window still holds the game it opened with");
  assert.equal(p.note(), "This game was changed on another device: Final 40–10. Close and reopen to see it.");
  assert.equal(patch(p.window()!.rowVersion, { status: "completed", ourScore: 31, opponentScore: 22 }), 409, "refused");
  assert.deepEqual([server.game.ourScore, server.game.opponentScore], [40, 10], "the other device's result stands");
  // Closed and reopened, the window starts from the game as it is now.
  p.close();
  assert.equal(p.window(), null);
  p.open();
  assert.equal(p.window()?.rowVersion, 2);
  assert.equal(p.window()?.ourScore, 40);
  assert.equal(p.note(), null);
}

// Nothing changed elsewhere: three re-reads later the save goes through.
{
  reset();
  const p = page();
  p.load();
  p.open();
  for (let i = 0; i < 3; i++) p.load();
  assert.equal(p.note(), null);
  assert.equal(patch(p.window()!.rowVersion, { status: "completed", ourScore: 31, opponentScore: 22 }), 200);
  assert.deepEqual([server.game.ourScore, server.game.opponentScore], [31, 22]);
}

// Opened from a link before the game has loaded (?complete=1): takes the game when it arrives, then keeps it.
{
  reset();
  const p = page();
  p.open();
  assert.equal(p.window(), null);
  p.load();
  assert.equal(p.window()?.rowVersion, 1);
  patch(1, { ourScore: 2 });
  p.load();
  assert.equal(p.window()?.rowVersion, 1);
}

// The page's own timer: a window left open for 45 seconds sees three re-reads, 15 seconds apart, with the
// coach touching nothing. Scored on another device after the first: refused and told. Nothing changed: saves.
for (const otherDeviceScores of [true, false]) {
  reset();
  const p = page();
  p.load();
  p.open();
  for (let sec = 15; sec <= 45; sec += 15) {
    if (otherDeviceScores && sec === 30) patch(1, { status: "completed", ourScore: 40, opponentScore: 10 });
    p.load();
    assert.equal(p.window()?.rowVersion, 1, `at ${sec} s the window still holds the game it opened with`);
  }
  const saved = patch(p.window()!.rowVersion, { status: "completed", ourScore: 31, opponentScore: 22 });
  if (otherDeviceScores) {
    assert.equal(saved, 409);
    assert.deepEqual([server.game.ourScore, server.game.opponentScore], [40, 10]);
    assert.equal(p.note(), "This game was changed on another device: Final 40–10. Close and reopen to see it.");
  } else {
    assert.equal(saved, 200);
    assert.deepEqual([server.game.ourScore, server.game.opponentScore], [31, 22]);
    assert.equal(p.note(), null);
  }
}

// The words: a change that isn't a final score says so without one; no versions to compare says nothing.
assert.equal(changedSinceOpened({ rowVersion: 1 }, { rowVersion: 2, status: "scheduled" }), "This game was changed on another device. Close and reopen to see it.");
assert.equal(changedSinceOpened({ rowVersion: 1 }, { rowVersion: 2, status: "completed", ourScore: 0, opponentScore: 0 }), "This game was changed on another device: Final 0–0. Close and reopen to see it.");
assert.equal(changedSinceOpened({ rowVersion: 3 }, { rowVersion: 3, status: "completed", ourScore: 1, opponentScore: 2 }), null);
assert.equal(changedSinceOpened({}, { rowVersion: 2 }), null);
assert.equal(changedSinceOpened(null, { rowVersion: 2 }), null);

console.log("windows-keep-version: ok");
