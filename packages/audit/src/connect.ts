// Connection factory. The DSN always comes from settings (env-sourced secret via
// packages/config) — this package never reads process.env.
import postgres from "postgres";
import type { Sql } from "postgres";

export function connect(databaseUrl: string): Sql {
  return postgres(databaseUrl, { max: 10 });
}

export async function close(sql: Sql): Promise<void> {
  await sql.end();
}
