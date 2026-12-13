/**
 * Where to go back to after signing in. The app's signed-out redirect saves the page the coach was on, and
 * after sign-in (which always lands on "/") it is opened again (App.tsx: StashAndRedirectToSignIn,
 * PendingInviteRedirect). Anything that sends a coach to sign in itself saves it the same way.
 */
export const RETURN_URL_KEY = "lineupLab.returnUrl";

/** Save `location` (a path inside the app) to come back to after sign-in. Auth pages and "/" are not saved. */
export function rememberReturnUrl(location: string): void {
  const skip = location === "/" || location.startsWith("/sign-in") || location.startsWith("/sign-up") || location.startsWith("/join/");
  if (skip) return;
  try {
    sessionStorage.setItem(RETURN_URL_KEY, location);
  } catch {
    // sessionStorage unavailable: sign-in still works, it just lands on "/".
  }
}
