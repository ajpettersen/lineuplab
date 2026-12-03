// Team colors stay readable whatever pair a coach picks. Run: node test/team-theme.test.ts
import assert from "node:assert/strict";
import { contrast, parseHsl, teamTheme } from "../src/lib/team-theme.ts";

const get = (t: Record<string, string>, k: string) => parseHsl(t[k].replace(/^hsl\((.*)\)$/, "$1"))!;

assert.deepEqual(teamTheme(null, null), {}, "no team colors: the app's own");
assert.deepEqual(teamTheme("blue", undefined), {}, "nonsense is ignored");

const blue = "215 90% 38%";
const black = "0 0% 8%";
const blueBlack = teamTheme(blue, black);
assert.equal(blueBlack["--primary"], blue, "buttons are blue");
assert.equal(blueBlack["--brand"], `hsl(${black})`, "bars are black");
assert.equal(get(blueBlack, "--accent").h, 215, "highlights are blue, not black on black");
assert.equal(get(blueBlack, "--board-highlight").h, 215);
const blackBlue = teamTheme(black, blue);
assert.equal(blackBlue["--brand"], `hsl(${black})`, "the other way round: bars are black too");
assert.equal(get(blackBlue, "--accent").h, 215);
const navyGold = teamTheme("220 85% 25%", "42 95% 55%");
assert.equal(navyGold["--accent"], "42 95% 55%", "colors that already read are left alone");

const white = parseHsl("0 0% 100%")!;
const all = ["0 0% 0%", black, "0 0% 50%", "0 0% 100%", blue, "200 80% 45%", "55 100% 50%", "120 70% 30%", "350 75% 50%", "280 50% 30%", "220 85% 22%"];
for (const a of all) {
  for (const b of all) {
    const t = teamTheme(a, b);
    const pair = `${a} / ${b}`;
    assert.ok(contrast(get(t, "--brand"), white) >= 4.5, `white on the header: ${pair}`);
    assert.ok(contrast(get(t, "--board"), white) >= 4.5, `white on the scoreboard: ${pair}`);
    assert.ok(contrast(get(t, "--accent"), get(t, "--brand")) >= 4.4, `highlight on the header: ${pair}`);
    assert.ok(contrast(get(t, "--board-highlight"), get(t, "--board")) >= 6.5, `clock on the scoreboard: ${pair}`);
    assert.ok(contrast(get(t, "--primary"), white) >= 2.9, `buttons on the page: ${pair}`);
    assert.ok(contrast(get(t, "--primary"), get(t, "--primary-foreground")) >= 3.4, `button text: ${pair}`);
    assert.ok(contrast(get(t, "--accent"), get(t, "--accent-foreground")) >= 3.4, `text on a highlight: ${pair}`);
  }
}
console.log("team-theme: all checks passed");
