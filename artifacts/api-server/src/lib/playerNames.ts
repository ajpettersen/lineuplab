/**
 * How a player's name is stored. Only the first name is required: plenty of
 * coaches know their roster by first names, so `lastName` may be "".
 *
 * `name` is the display string, always derived here ("First Last", or just
 * "First"). When a caller sends one typed line as `name` (a pasted roster),
 * the last word becomes the last name and a single word stays a first name.
 */
export function playerNameParts(input: {
  firstName?: string | null;
  lastName?: string | null;
  name?: string | null;
}): { firstName: string; lastName: string; name: string } {
  let firstName = (input.firstName ?? "").trim();
  let lastName = (input.lastName ?? "").trim();
  if (!firstName && !lastName && input.name) {
    const tokens = input.name.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 1) {
      firstName = tokens[0]!;
    } else if (tokens.length > 1) {
      firstName = tokens.slice(0, -1).join(" ");
      lastName = tokens[tokens.length - 1]!;
    }
  }
  return { firstName, lastName, name: [firstName, lastName].filter(Boolean).join(" ") };
}
