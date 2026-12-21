import assert from "node:assert/strict";
import { shortfall } from "../src/lib/standalone-viewport.ts";

const iphone16Pro = { screenWidth: 402, screenHeight: 874 };
// WebKit bug 313800: a home-screen app 62 px short of the screen.
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 812, ...iphone16Pro }), 62);
// The whole screen: nothing to do.
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 874, ...iphone16Pro }), 0);
// In Safari (not from the home screen) the URL bar takes room on purpose.
assert.equal(shortfall({ standalone: false, innerWidth: 402, innerHeight: 708, ...iphone16Pro }), 0);
// Sideways: iOS still reports the screen in portrait. 371 of 430 (bug 313800, comment 5).
assert.equal(shortfall({ standalone: true, innerWidth: 932, innerHeight: 371, screenWidth: 430, screenHeight: 932 }), 59);
assert.equal(shortfall({ standalone: true, innerWidth: 932, innerHeight: 430, screenWidth: 430, screenHeight: 932 }), 0);
// The keyboard up (half the screen): not this.
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 420, ...iphone16Pro }), 0);
// Rounding.
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 870, ...iphone16Pro }), 0);
// Nothing known yet.
assert.equal(shortfall({ standalone: true, innerWidth: 0, innerHeight: 0, ...iphone16Pro }), 0);
console.log("standalone-viewport: ok");
