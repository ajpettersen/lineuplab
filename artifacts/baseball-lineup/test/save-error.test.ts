import assert from "node:assert/strict";
import { plainSaveError } from "../src/lib/save-error.ts";

const api = (status: number, error?: unknown) => Object.assign(new Error(`HTTP ${status} Whatever: ${String(error ?? "")}`), { status, data: error === undefined ? null : { error } });
const OFFLINE = "Couldn't reach Lineup Lab. Check your connection, then try again.";
const SERVER = "Lineup Lab had a problem and didn't save that. Try again in a moment.";

// What the browser says when the request never arrived.
assert.equal(plainSaveError(new TypeError("Failed to fetch")), OFFLINE);
assert.equal(plainSaveError(new TypeError("Load failed")), OFFLINE);
assert.equal(plainSaveError(new TypeError("NetworkError when attempting to fetch resource.")), OFFLINE);

// A server fault never shows its own text.
assert.equal(plainSaveError(api(500, "boom")), SERVER);
assert.equal(plainSaveError(api(503)), SERVER);
assert.equal(plainSaveError(new Error("Request failed (500)")), SERVER);
assert.equal(plainSaveError(new Error("HTTP 502 Bad Gateway")), SERVER);

// A sentence the server wrote for the coach is kept.
assert.equal(plainSaveError(api(400, "First name is required")), "First name is required");
const viewOnly = "You're on Testville Tigers with view-only access, and this needs 'full' access. To work on your own team, switch teams from the team menu.";
assert.equal(plainSaveError(api(403, viewOnly)), viewOnly);
// A validation dump is not.
assert.equal(plainSaveError(api(400, '[{"code":"invalid_type","path":["firstName"]}]')), "That couldn't be saved. Check what you typed and try again.");
assert.equal(plainSaveError(api(400)), "That couldn't be saved. Check what you typed and try again.");

assert.equal(plainSaveError(api(401, "Unauthorized")), "You've been signed out. Sign in again, then try once more.");
assert.equal(plainSaveError(api(409)), "Someone else changed this at the same time. Reload the page and try again.");
assert.equal(plainSaveError(api(429)), "Too many tries in a row. Wait a moment, then try again.");

// Anything else: no raw text, still something to do.
assert.equal(plainSaveError(new Error("undefined is not a function")), "That didn't save. Try again.");
assert.equal(plainSaveError(null), "That didn't save. Try again.");
assert.equal(plainSaveError("boom"), "That didn't save. Try again.");
for (const e of [new TypeError("Failed to fetch"), api(500, "boom"), new Error("x")]) assert.doesNotMatch(plainSaveError(e), /fetch|HTTP|boom|Error/);

console.log("save-error: ok");
