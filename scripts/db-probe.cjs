const { Database } = require("node-sqlite3-wasm");
const path = require("node:path");
const db = new Database(path.join(process.cwd(), "data", "market.db"));
try {
  db.exec("PRAGMA journal_mode = WAL;");
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(["seed_done"]);
  console.log("seed_done:", row);
  const users = db.prepare("SELECT id, name FROM users LIMIT 3").all([]);
  console.log("users:", users);
  const c = db.prepare("SELECT COUNT(*) AS c FROM listings").get([]);
  console.log("listings:", c);
} catch (e) {
  console.error("ERR:", e && e.message, "\n", e && e.stack && e.stack.split("\n").slice(0, 4).join("\n"));
} finally {
  db.close();
}
