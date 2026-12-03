/**
 * What you'd call each player across the gym: first name only, plus a last
 * initial when two share one ("Vinny J", "Vinny V"), or the whole last name
 * if even the initials match.
 */
export function shortNames(players: { id: string; name: string }[]): Map<string, string> {
  const people = players.map((p) => {
    const words = p.name.trim().split(/\s+/);
    const last = words.length > 1 ? words[words.length - 1] : "";
    return { id: p.id, options: [words[0], last ? `${words[0]} ${last[0].toUpperCase()}` : words[0], last ? `${words[0]} ${last}` : words[0]] };
  });
  const shared = (level: number, name: string) => people.filter((p) => p.options[level].toLowerCase() === name.toLowerCase()).length > 1;
  return new Map(people.map((p) => [p.id, p.options.find((name, level) => !shared(level, name)) ?? p.options[2]]));
}
