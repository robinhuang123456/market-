// 模拟两个 worker 同时执行 createDb 的 DDL 批处理
const { Database } = require("node-sqlite3-wasm");
const p = "data/race-ddl.db";
try { require("fs").unlinkSync(p); } catch {}
const db = new Database(p);
console.log(`[${process.argv[2]}] opened`);
try {
  db.exec(`
    PRAGMA busy_timeout = 10000;
    PRAGMA journal_mode = DELETE;
    CREATE TABLE IF NOT EXISTS t1(a);
    CREATE TABLE IF NOT EXISTS t2(b);
    ALTER TABLE t1 ADD COLUMN c TEXT DEFAULT '';
  `);
  console.log(`[${process.argv[2]}] DDL OK`);
} catch (e) {
  console.log(`[${process.argv[2]}] DDL ERR:`, e.message);
}
db.close();
process.exit(0);
