/**
 * What you'd call each player across the gym: first name only, plus a last
 * initial when two share one ("Vinny J", "Vinny V"), or the whole last name
 * if even the initials match.
 *
 * A last name is optional, so two players can still come out the same
 * ("Avery", "Avery"). Those get their jersey number ("Avery 4", "Avery 12")
 * when `numberOf` knows one; with no number they stay the same.
 */
export function shortNames(
  players: { id: string; name: string }[],
  numberOf?: (id: string) => number | null | undefined,
): Map<string, string> {
  const people = players.map((p) => {
    const words = p.name.trim().split(/\s+/);
    const last = words.length > 1 ? words[words.length - 1] : "";
    return { id: p.id, options: [words[0], last ? `${words[0]} ${last[0].toUpperCase()}` : words[0], last ? `${words[0]} ${last}` : words[0]] };
  });
  const shared = (level: number, name: string) => people.filter((p) => p.options[level].toLowerCase() === name.toLowerCase()).length > 1;
  const named = people.map((p) => ({ id: p.id, name: p.options.find((name, level) => !shared(level, name)) ?? p.options[2] }));
  const count = new Map<string, number>();
  for (const p of named) count.set(p.name.toLowerCase(), (count.get(p.name.toLowerCase()) ?? 0) + 1);
  return new Map(
    named.map((p) => {
      const number = (count.get(p.name.toLowerCase()) ?? 0) > 1 ? numberOf?.(p.id) : null;
      return [p.id, number != null ? `${p.name} ${number}` : p.name];
    }),
  );
}
