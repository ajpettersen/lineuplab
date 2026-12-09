import assert from "node:assert/strict";
import { rosterLines } from "../src/lib/player-name.ts";

// A typed or pasted roster: one player per line. This decides whether setup
// has unsaved names (Continue saves them, a Skip asks first).
assert.deepEqual(rosterLines("Avery\n\n  Blake   Stone \r\nCasey\n   \n"), ["Avery", "Blake Stone", "Casey"]);
assert.deepEqual(rosterLines("Avery"), ["Avery"]);
// Nothing typed, or only spaces and blank lines: nothing to save or ask about.
assert.deepEqual(rosterLines(""), []);
assert.deepEqual(rosterLines("   \n\n\t\r\n"), []);
// The same name twice is two lines; the server decides what to do with them.
assert.deepEqual(rosterLines("Avery\nAvery"), ["Avery", "Avery"]);

console.log("roster-lines: ok");
