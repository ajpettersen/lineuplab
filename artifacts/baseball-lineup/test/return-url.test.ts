// Where sign-in goes back to (lib/return-url.ts), shared by the app's signed-out redirect and the court
// display's "Sign in" button.
import assert from "node:assert/strict";
const store = new Map<string, string>();
(globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
const { RETURN_URL_KEY, rememberReturnUrl } = await import("../src/lib/return-url.ts");
assert.equal(RETURN_URL_KEY, "lineupLab.returnUrl", "the key App.tsx has always used");
rememberReturnUrl("/games/147/display");
assert.equal(store.get(RETURN_URL_KEY), "/games/147/display");
for (const skipped of ["/", "/sign-in", "/sign-in/factor", "/sign-up", "/join/abc"]) {
  rememberReturnUrl(skipped);
  assert.equal(store.get(RETURN_URL_KEY), "/games/147/display", `${skipped} is not saved`);
}
// No sessionStorage: no throw.
(globalThis as any).sessionStorage = { setItem() { throw new Error("blocked"); } };
rememberReturnUrl("/games/1/display");
console.log("return-url: ok");
