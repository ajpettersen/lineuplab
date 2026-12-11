/**
 * Turns whatever a failed save threw into words a coach can act on.
 *
 * The browser and the API client say things like "Failed to fetch" or
 * "HTTP 500 Internal Server Error: boom". Those mean nothing on a
 * sideline. This keeps the server's own sentence when it wrote one for
 * the coach (a 4xx such as "First name is required"), and otherwise says
 * what happened and what to do next.
 */
export function plainSaveError(err: unknown): string {
  const status = statusOf(err);
  const fromServer = serverSentence(err);
  if (status === 401) return "You've been signed out. Sign in again, then try once more.";
  if (status === 409) return fromServer ?? "Someone else changed this at the same time. Reload the page and try again.";
  if (status === 413) return "That was too much to save at once. Try a smaller batch.";
  if (status === 429) return "Too many tries in a row. Wait a moment, then try again.";
  if (status !== null && status >= 500) return "Lineup Lab had a problem and didn't save that. Try again in a moment.";
  if (status !== null && status >= 400) return fromServer ?? "That couldn't be saved. Check what you typed and try again.";
  if (looksOffline(err)) return "Couldn't reach Lineup Lab. Check your connection, then try again.";
  return "That didn't save. Try again.";
}

function statusOf(err: unknown): number | null {
  if (err && typeof err === "object") {
    const status = (err as { status?: unknown }).status;
    if (typeof status === "number" && status >= 100 && status < 600) return status;
    const message = (err as { message?: unknown }).message;
    // Hand-rolled fetches throw "Request failed (500)"; the client throws "HTTP 500 …".
    const m = typeof message === "string" ? /^(?:HTTP |Request failed \()(\d{3})\b/.exec(message) : null;
    if (m) return Number(m[1]);
  }
  return null;
}

/** The server's own message, when it reads like a sentence written for a person. */
function serverSentence(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const data = (err as { data?: unknown }).data;
  const raw =
    data && typeof data === "object" && typeof (data as { error?: unknown }).error === "string"
      ? (data as { error: string }).error
      : null;
  const text = (raw ?? "").trim();
  // Validation dumps ("[{ code: … }]") and stack-ish text are not for coaches.
  if (!text || text.length > 200 || /^[[{]/.test(text) || /\bat \w+ \(|Error:/.test(text)) return null;
  return text;
}

function looksOffline(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const message = err && typeof err === "object" ? String((err as { message?: unknown }).message ?? "") : String(err ?? "");
  return /failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(message);
}
