// A 进程：开写事务并持锁 6 秒
const { Database } = require("node-sqlite3-wasm");
const path = require("node:path");
const p = path.join(process.cwd(), "data", "race-test.db");
try { require("fs").unlinkSync(p); } catch {}
const db1 = new Database(p);
db1.exec("CREATE TABLE IF NOT EXISTS t(a)");
db1.exec("BEGIN");
db1.prepare("INSERT INTO t VALUES (?)").run([1]);
console.log("A: locked");
setTimeout(() => { db1.exec("COMMIT"); db1.close(); console.log("A: released"); process.exit(0); }, 6000);
