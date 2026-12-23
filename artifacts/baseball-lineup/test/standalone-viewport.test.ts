import assert from "node:assert/strict";
import { readViewport, relayoutIfShort, shortfall } from "../src/lib/standalone-viewport.ts";

const iphone16Pro = { screenWidth: 402, screenHeight: 874 };
const under = { insetTop: 62, insetLeft: 0, insetRight: 0 }; // drawn under the see-through bar (an old icon)
const below = { insetTop: 0, insetLeft: 0, insetRight: 0 }; // starts below the solid black bar

// Old icon, see-through bar: a home-screen app 62 px short of the screen (iOS 26, WebKit 254868 / 301994).
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 812, ...iphone16Pro, ...under }), 62);
// Solid black bar: the same 812 of 874, but the page starts below the bar and reaches the bottom edge.
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 812, ...iphone16Pro, ...below }), 0);
// The whole screen: nothing to do.
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 874, ...iphone16Pro, ...under }), 0);
// In Safari (not from the home screen) the URL bar takes room on purpose.
assert.equal(shortfall({ standalone: false, innerWidth: 402, innerHeight: 708, ...iphone16Pro, ...under }), 0);
// Sideways, as before: iOS still reports the screen in portrait, the status bar is hidden and the insets
// are at the sides. 371 of 430 is short; 430 of 430 isn't.
const sideways = { insetTop: 0, insetLeft: 59, insetRight: 59 };
assert.equal(shortfall({ standalone: true, innerWidth: 932, innerHeight: 371, screenWidth: 430, screenHeight: 932, ...sideways }), 59);
assert.equal(shortfall({ standalone: true, innerWidth: 932, innerHeight: 430, screenWidth: 430, screenHeight: 932, ...sideways }), 0);
// An iPad on its side under the solid bar: starts below its 24 px bar, no side insets, not short.
assert.equal(shortfall({ standalone: true, innerWidth: 1180, innerHeight: 796, screenWidth: 820, screenHeight: 1180, ...below }), 0);
// The keyboard up (half the screen): not this.
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 420, ...iphone16Pro, ...under }), 0);
// Rounding.
assert.equal(shortfall({ standalone: true, innerWidth: 402, innerHeight: 870, ...iphone16Pro, ...under }), 0);
// Nothing known yet.
assert.equal(shortfall({ standalone: true, innerWidth: 0, innerHeight: 0, ...iphone16Pro, ...under }), 0);

// The whole check on a made-up home-screen window: insets read through the probe, #root hidden and shown
// only when the page is short.
function fakeWindow(insetTop: number) {
  const log: string[] = [];
  let probes = 0;
  const root = {
    style: {
      set display(v: string) {
        log.push(`display=${v}`);
      },
    },
    get offsetHeight() {
      log.push("reflow");
      return 812;
    },
  };
  const w = {
    navigator: { standalone: true },
    innerWidth: 402,
    innerHeight: 812,
    screen: { width: 402, height: 874 },
    document: {
      createElement: () => ({ style: { cssText: "" }, setAttribute() {} }),
      body: {
        appendChild: () => void probes++,
        removeChild: () => void probes--,
      },
      getElementById: (id: string) => (id === "root" ? root : null),
    },
    getComputedStyle: (el: { style: { cssText: string } }) => {
      assert.match(el.style.cssText, /padding-top:env\(safe-area-inset-top/);
      return { paddingTop: `${insetTop}px`, paddingLeft: "0px", paddingRight: "0px" };
    },
  };
  return { w: w as unknown as Window, log, probes: () => probes };
}

// Solid bar: top inset 0, page 402x812 in a 402x874 screen. No shortfall (so the tabs keep the 34 px
// home-indicator padding and no data-short-page), and #root is never touched.
{
  const f = fakeWindow(0);
  assert.equal(readViewport(f.w).insetTop, 0);
  assert.equal(shortfall(readViewport(f.w)), 0);
  assert.equal(relayoutIfShort(f.w), false);
  assert.deepEqual(f.log, []);
  assert.equal(f.probes(), 0, "the probe is removed again");
}
// Old icon: top inset 62, page 812. The guard works as before: a 62 px shortfall and a relayout of #root.
{
  const f = fakeWindow(62);
  assert.equal(shortfall(readViewport(f.w)), 62);
  assert.equal(relayoutIfShort(f.w), true);
  assert.deepEqual(f.log, ["display=none", "reflow", "display="]);
  assert.equal(f.probes(), 0);
}
// A browser tab never makes a probe.
{
  const f = fakeWindow(62);
  (f.w as unknown as { navigator: { standalone: boolean } }).navigator.standalone = false;
  assert.deepEqual([readViewport(f.w).insetTop, relayoutIfShort(f.w)], [0, false]);
}
console.log("standalone-viewport: ok");
