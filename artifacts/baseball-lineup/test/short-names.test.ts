import assert from "node:assert/strict";
import { shortNames } from "../src/lib/short-names.ts";
const of = (...names: string[]) => [...shortNames(names.map((name, i) => ({ id: String(i), name }))).values()];
assert.deepEqual(of("Luke Adams", "Vinny Jones", "vinny Vale", "Max"), ["Luke", "Vinny J", "vinny V", "Max"]);
assert.deepEqual(of("Sam Hill", "Sam Hart", "Sam Poe"), ["Sam Hill", "Sam Hart", "Sam P"]);
assert.deepEqual(of("Vinnie J", "Vinnie V"), ["Vinnie J", "Vinnie V"]);
console.log("short-names: all checks passed");
