/**
 * A save that was on its way to the server when the page was reloaded or
 * closed. Only saves WAITING for a connection used to be kept on the
 * device; one already being sent (a slow reconnect) was not, so if the
 * reload cut it off it was gone, and if it had landed the page didn't know.
 *
 * Now a save being sent is kept too, written down as "waiting". After the
 * reload it goes out again with the others, in order. That is safe only
 * because it carries the same repeat key (Idempotency-Key): if the first
 * try did reach the server, the server answers the second with what it
 * already did instead of doing it twice. A save without a key is not kept.
 */
interface MutationLike {
  state: { status?: string; isPaused?: boolean; variables?: unknown };
}

const hasRepeatKey = (variables: unknown): boolean => {
  const sync = (variables as { _sync?: { key?: unknown } } | null | undefined)?._sync;
  return typeof sync?.key === "string" && sync.key.length > 0;
};

/** Which saves are written to the device: those waiting, and those being sent that can safely be sent again. */
export function shouldKeepSave(m: MutationLike): boolean {
  if (m.state.isPaused) return true;
  return m.state.status === "pending" && hasRepeatKey(m.state.variables);
}

/** The copy written to the device: a save that was being sent is stored as waiting, so a reload sends it again. */
export function asWaiting<C extends { clientState: { mutations: unknown[] } }>(client: C): C {
  const mutations = (client.clientState.mutations as MutationLike[]).map((m) =>
    m.state.status === "pending" && !m.state.isPaused ? { ...m, state: { ...m.state, isPaused: true } } : m,
  );
  return { ...client, clientState: { ...client.clientState, mutations } };
}
