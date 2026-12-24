// قاعدة البيانات: SQLite عبر Drizzle، ملف واحد على قرص ثابت.
// على Railway يُركَّب Volume على /data ويُضبط DATABASE_PATH=/data/checkmate.db
// حتى تبقى الحسابات والمباريات بعد كل نشر. محلياً الافتراضي ./data/checkmate.db.

import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as schema from "./schema";
import type { Db } from "./framework";

export function databasePath(): string {
  return process.env.DATABASE_PATH ?? join(process.cwd(), "data", "checkmate.db");
}

/** يطبق ترحيلات drizzle/*.sql التي لم تُطبق بعد، ويسجلها في جدول _migrations. */
function migrate(sqlite: Database): void {
  sqlite.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const applied = new Set(
    sqlite
      .query<{ name: string }, []>("SELECT name FROM _migrations")
      .all()
      .map((row) => row.name),
  );
  const dir = join(import.meta.dir, "..", "..", "drizzle");
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    const statements = readFileSync(join(dir, file), "utf8")
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0);
    const run = sqlite.transaction(() => {
      for (const statement of statements) sqlite.exec(statement);
      sqlite
        .query("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)")
        .run(file, Date.now());
    });
    run();
    console.log(`migration applied: ${file}`);
  }
}

export function openDatabase(path: string = databasePath()): Db {
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path, { create: true });
  sqlite.exec("PRAGMA journal_mode = WAL");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec("PRAGMA busy_timeout = 5000");
  migrate(sqlite);
  return drizzle(sqlite, { schema });
}
