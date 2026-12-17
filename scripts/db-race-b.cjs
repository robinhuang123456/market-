// B 进程：busy_timeout 下尝试写（应等待 A 释放后成功）
const { Database } = require("node-sqlite3-wasm");
const path = require("node:path");
const p = path.join(process.cwd(), "data", "race-test.db");
const db2 = new Database(p);
db2.exec("PRAGMA busy_timeout = 10000;");
const t0 = Date.now();
try {
  db2.prepare("INSERT INTO t VALUES (?)").run([2]);
  console.log("B: insert OK after", Date.now() - t0, "ms (跨进程等待成功)");
} catch (e) {
  console.log("B: ERR after", Date.now() - t0, "ms:", e.message);
}
db2.close();
process.exit(0);
