const { Database } = require("node-sqlite3-wasm");
const path = require("node:path");
const p = path.join(process.cwd(), "data", "race-test.db");
try { require("fs").unlinkSync(p); } catch {}

// 连接1：建表并持有写事务
const db1 = new Database(p);
db1.exec("PRAGMA busy_timeout = 10000;");
db1.exec("CREATE TABLE IF NOT EXISTS t(a)");
db1.exec("BEGIN");
db1.prepare("INSERT INTO t VALUES (?)").run([1]);
console.log("db1 in transaction");

// 连接2：busy_timeout 下写操作应等待而非立刻 SQLITE_BUSY
try {
  const db2 = new Database(p);
  db2.exec("PRAGMA busy_timeout = 10000;");
  db2.prepare("INSERT INTO t VALUES (?)").run([2]);
  console.log("db2 insert: OK (等待成功)");
  db2.close();
} catch (e) {
  console.log("db2 ERR:", e.message);
}
db1.exec("COMMIT");
db1.close();
require("fs").unlinkSync(p);
