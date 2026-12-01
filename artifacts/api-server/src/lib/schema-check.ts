import { getTableColumns, getTableName, is, Table } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "@workspace/db";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { logger } from "./logger";

/**
 * Shout at boot if the database is missing a column the code selects.
 *
 * Deploys don't run migrations here (see CLAUDE.md): schema changes are
 * applied by hand. Forget one and Drizzle keeps asking for the column —
 * every query selecting that table 500s, which in the app looks exactly
 * like the team's data having been deleted. That happened: `home_away`
 * shipped in the code and not the database, and a coach opened the app
 * to an empty season.
 *
 * This can't fix it, but it turns a silent, scary failure into a loud
 * line in the deploy logs naming the column to add.
 */
export async function checkSchemaDrift(): Promise<void> {
  try {
    // Drizzle's table generics don't unify, so walk them as the base
    // Table type — all we need is each one's name and column names.
    const tables = Object.values(schema).filter((value) => is(value, PgTable)) as Table[];
    const expected = new Map<string, string[]>();
    for (const table of tables) {
      expected.set(
        getTableName(table),
        Object.values(getTableColumns(table)).map((column) => column.name),
      );
    }

    const { rows } = await db.execute<{ table_name: string; column_name: string }>(
      sql`select table_name, column_name from information_schema.columns where table_schema = 'public'`,
    );
    const actual = new Map<string, Set<string>>();
    for (const row of rows) {
      const set = actual.get(row.table_name) ?? new Set<string>();
      set.add(row.column_name);
      actual.set(row.table_name, set);
    }

    const problems: string[] = [];
    for (const [table, columns] of expected) {
      const live = actual.get(table);
      if (!live) {
        problems.push(`table "${table}" is missing entirely`);
        continue;
      }
      const missing = columns.filter((c) => !live.has(c));
      if (missing.length > 0) problems.push(`${table}: ${missing.join(", ")}`);
    }

    if (problems.length === 0) {
      logger.info({ tables: expected.size }, "schema check: database matches the code");
      return;
    }
    logger.error(
      { problems },
      "SCHEMA DRIFT — the database is missing columns the code selects. Every query touching these tables will fail. Apply the matching SQL in lib/db/sql.",
    );
  } catch (err) {
    // Never block boot on the check itself.
    logger.warn({ err }, "schema check could not run");
  }
}
