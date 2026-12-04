/**
 * Quick ad-hoc SQL against the local card DB.
 * Usage: npm run db:query -- "SELECT COUNT(*) FROM cards"
 */
import Database from "better-sqlite3";
import path from "node:path";

const sql = process.argv[2];
if (!sql) {
  console.error('Usage: npm run db:query -- "SELECT ..."');
  process.exit(1);
}

const db = new Database(path.join(process.cwd(), "data", "cards.sqlite"), {
  readonly: true,
});
try {
  const rows = db.prepare(sql).all();
  console.table(rows);
  console.log(`${rows.length} row(s)`);
} finally {
  db.close();
}
