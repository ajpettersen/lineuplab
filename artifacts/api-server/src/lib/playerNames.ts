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

/**
 * Reads one typed or pasted roster line: a name, optionally with a jersey
 * number in front ("12 Casey Jones", "#12 Casey", "12. Casey") or behind
 * ("Drew Park #7", "Drew Park 7", "Drew (7)"), and optionally written
 * "Last, First".
 */
export function parseRosterLine(line: string): {
  firstName: string;
  lastName: string;
  name: string;
  number: number | null;
} {
  let text = line.trim().replace(/\s+/g, " ");
  let number: number | null = null;
  const leading = /^#?(\d{1,3})\s*[.)\-:]?\s+(\S.*)$/.exec(text);
  const trailing =
    /^(.*\S)\s*\(#?(\d{1,3})\)$/.exec(text) ??
    /^(.*\S)[\s,\-]+#(\d{1,3})$/.exec(text) ??
    /^(.*\S)[\s,\-]+(\d{1,3})$/.exec(text);
  if (leading) {
    number = Number(leading[1]);
    text = leading[2]!;
  } else if (trailing) {
    number = Number(trailing[2]);
    text = trailing[1]!;
  }
  text = text.replace(/[\s,\-]+$/, "").trim();
  const comma = text.indexOf(",");
  if (comma >= 0) {
    const last = text.slice(0, comma).trim();
    const first = text.slice(comma + 1).replace(/,/g, " ").trim();
    if (first && last) return { ...playerNameParts({ firstName: first, lastName: last }), number };
    text = (first || last).trim();
  }
  return { ...playerNameParts({ name: text }), number };
}

/**
 * How a pasted line is matched to someone already on the roster: the same
 * full name (any capitals) and the same jersey number, or no number on both.
 */
export function rosterKey(p: {
  firstName?: string | null;
  lastName?: string | null;
  name?: string | null;
  number?: number | null;
}): string {
  const display =
    [(p.firstName ?? "").trim(), (p.lastName ?? "").trim()].filter(Boolean).join(" ") || (p.name ?? "").trim();
  return `${display.toLowerCase()}|${p.number ?? ""}`;
}
