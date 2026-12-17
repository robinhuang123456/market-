import type { Database as WasmDatabase } from "node-sqlite3-wasm";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { LAW } from "./law";
import { dataDir } from "./dataDir";

// 运行时加载 WASM 驱动：eval("require") 对打包器不可见，
// 规避 Turbopack 为外部包建符号链接（Windows 无开发者模式时报拒绝访问）。
// 部署产物由 build.sh 显式拷贝 node_modules/node-sqlite3-wasm。
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const loadWasmDatabase = (): typeof WasmDatabase =>
  (eval("require") as (m: string) => { Database: typeof WasmDatabase })("node-sqlite3-wasm").Database;

// 数据目录：本地默认 data/；部署端由 run.sh 设 MARKET_DATA_DIR=绝对可写目录
const DB_DIR = dataDir();
const DB_PATH = path.join(DB_DIR, "market.db");

// ============ SQLite 驱动适配层 ============
// node-sqlite3-wasm（纯 WASM，本地/部署端 Node 20/22/24 通用）。
// 与 node:sqlite/better-sqlite3 的差异：语句用完必须 finalize。
// 这里包一层：一次性 prepare(...).get/run/all(...) 链自动 finalize，调用方代码零改动。
interface RunInfo {
  changes: number;
  lastInsertRowid: number;
}
interface Stmt {
  run: (...args: unknown[]) => RunInfo;
  get: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
}
interface MarketDb {
  exec: (sql: string) => void;
  prepare: (sql: string) => Stmt;
}

function wrapDb(raw: WasmDatabase): MarketDb {
  return {
    exec: (sql) => {
      raw.exec(sql);
    },
    prepare: (sql) => {
      const stmt = raw.prepare(sql);
      let finalized = false;
      const fin = () => {
        if (!finalized) {
          finalized = true;
          stmt.finalize();
        }
      };
      return {
        run: (...args) => {
          try {
            return stmt.run(args as never) as RunInfo;
          } finally {
            fin();
          }
        },
        get: (...args) => {
          try {
            return stmt.get(args as never);
          } finally {
            fin();
          }
        },
        all: (...args) => {
          try {
            return stmt.all(args as never) as unknown[];
          } finally {
            fin();
          }
        },
      };
    },
  };
}

declare global {
  // eslint-disable-next-line no-var
  var __mktDb: MarketDb | undefined;
}

// 同步休眠（Node 主线程可用 Atomics.wait）
function waitSync(ms: number) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    /* 环境不支持时退化为自旋 */
  }
}

function createDb(): MarketDb {
  fs.mkdirSync(DB_DIR, { recursive: true });
  const Database = loadWasmDatabase();
  // WASM VFS 的锁有时立刻报 busy（同进程/多 worker 启动竞态）：指数退避重试兜底
  for (let attempt = 1; ; attempt++) {
    let raw: WasmDatabase | null = null;
    try {
      raw = new Database(DB_PATH);
      const db = wrapDb(raw);
      db.exec(`
    PRAGMA busy_timeout = 10000; -- 多 worker 进程并发建库时等待锁，而不是立刻 SQLITE_BUSY
    PRAGMA journal_mode = DELETE; -- WASM VFS 不支持 WAL 共享内存，用回滚日志模式

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      password_hash TEXT DEFAULT '',
      persona TEXT DEFAULT '{}',          -- 画像：预算带/偏好/忌讳/习惯（宪法6：记住主人）
      credit INTEGER DEFAULT 600,          -- 信誉分：只来自真实订单
      credit_subject TEXT DEFAULT '',      -- guest:{手机号} 锚定
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS listings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      category TEXT DEFAULT 'general',
      material TEXT DEFAULT '{}',          -- 素材：{text, images[], video}
      guarantee_text TEXT DEFAULT '',      -- 宪法3：赔付承诺（必填才可上架）
      active INTEGER DEFAULT 0,            -- 访谈完成+主人确认 → 1（标记在售）
      instance_url TEXT DEFAULT '',        -- 跨实例：对方节点地址（空=本机）
      remote_ref TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      listing_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      ref_price REAL NOT NULL,             -- 平台锚价（比价基准）
      base_price REAL NOT NULL,            -- 底价红线（主人授权下限）
      unit TEXT DEFAULT '件',
      stock INTEGER DEFAULT 99,
      active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      side TEXT DEFAULT 'buy',             -- buy=主人与自己的管家 / sell=主人与自己的店长
      status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      role TEXT NOT NULL,                  -- me / ai / note
      content TEXT NOT NULL,
      ts TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER,
      buyer_user_id INTEGER DEFAULT 0,
      listing_id INTEGER NOT NULL,
      item_id INTEGER DEFAULT 0,
      item_name TEXT DEFAULT '',
      qty INTEGER DEFAULT 1,
      unit TEXT DEFAULT '件',
      service_date TEXT DEFAULT '',        -- 通用：履约日期；酒店类目呈现为入住日
      ref_price REAL NOT NULL,
      price REAL NOT NULL,                 -- 成交价（每单位）
      status TEXT DEFAULT 'confirmed',     -- confirmed / done / cancelled / awaiting_buyer_approval
      auto_pay INTEGER DEFAULT 0,          -- 自动支付授权
      source TEXT DEFAULT 'local',         -- local / a2a
      peer_ref TEXT DEFAULT '',            -- 对方节点订单号
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      out_trade_no TEXT NOT NULL,
      provider TEXT DEFAULT 'simulate',
      amount REAL NOT NULL,
      status TEXT DEFAULT 'created',       -- created / paid_escrow / settling / settled / refunded / disputed
      settle_at TEXT DEFAULT '',
      dispute_reason TEXT DEFAULT '',
      trade_no TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS credit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      delta INTEGER NOT NULL,
      reason TEXT NOT NULL,
      ts TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      side TEXT NOT NULL,                  -- seller（底价越权）/ buyer（候选不确定）
      user_id INTEGER NOT NULL,
      conversation_id INTEGER DEFAULT 0,
      title TEXT NOT NULL,
      detail TEXT DEFAULT '',
      payload TEXT DEFAULT '[]',           -- 选项（买家审批卡）
      decision TEXT DEFAULT '',            -- approved / rejected / choice:<n>
      ts INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS shipments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      carrier TEXT DEFAULT '',
      tracking_no TEXT DEFAULT '',
      status TEXT DEFAULT '已发货',
      events TEXT DEFAULT '[]',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS registry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id TEXT NOT NULL UNIQUE,
      url TEXT NOT NULL,
      summary TEXT DEFAULT '{}',           -- {listings:[{name,category,refPrice}], credit}
      ts INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS peers (
      url TEXT PRIMARY KEY,                -- 对方节点地址（网络发现的天然主键）
      node_id TEXT DEFAULT '',
      summary TEXT DEFAULT '{}',           -- 探活时刻的在售快照（诚实标注 reachable）
      source TEXT DEFAULT 'manual',        -- manual=主人填的 / gossip=邻居传染来的
      status TEXT DEFAULT 'unknown',       -- online / offline / unknown
      last_seen INTEGER DEFAULT 0,
      added_at INTEGER NOT NULL
    );
  `);

  // 老库迁移（幂等）
  // 旧 registry（node_id 全是本节点 id，多节点互相覆盖）→ 迁进 peers（按 url 去重）
  try {
    const oldRows = db
      .prepare("SELECT url, summary, ts FROM registry")
      .all() as { url: string; summary: string; ts: number }[];
    const cnt = db.prepare("SELECT COUNT(*) AS c FROM peers").get() as { c: number };
    if (cnt.c === 0) {
      for (const r of oldRows) {
        db.prepare(
          "INSERT INTO peers (url, summary, source, status, last_seen, added_at) VALUES (?, ?, 'manual', 'unknown', ?, ?) ON CONFLICT(url) DO NOTHING"
        ).run(r.url, r.summary, r.ts, r.ts);
      }
    }
  } catch (e) {
    if (String(e).includes("locked")) throw e; // 锁竞争交给外层重试
    /* 新库无 registry 数据，跳过 */
  }
  for (const [tbl, col] of [
    ["orders", "auto_pay INTEGER DEFAULT 0"],
    ["orders", "source TEXT DEFAULT 'local'"],
    ["orders", "peer_ref TEXT DEFAULT ''"],
    ["orders", "listing_name TEXT DEFAULT ''"],
    ["orders", "guarantee TEXT DEFAULT ''"],
    ["payments", "settle_at TEXT DEFAULT ''"],
    ["payments", "dispute_reason TEXT DEFAULT ''"],
    ["payments", "trade_no TEXT DEFAULT ''"],
    ["listings", "instance_url TEXT DEFAULT ''"],
    ["listings", "remote_ref TEXT DEFAULT ''"],
  ] as const) {
    try {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN ${col}`);
    } catch (e) {
      const msg = String(e);
      // 已存在列 / 锁竞争都忽略：迁移必须幂等（standalone 冷启动会重跑迁移）
      if (!msg.includes("locked") && !msg.includes("duplicate column name")) throw e;
    }
  }
      return db;
    } catch (e) {
      try {
        raw?.close();
      } catch {
        /* 关闭失败忽略 */
      }
      if (attempt >= 20 || !String(e).includes("locked")) throw e;
      waitSync(200 * attempt);
    }
  }
}

export function getDb() {
  if (!global.__mktDb) global.__mktDb = createDb();
  return global.__mktDb;
}

// ---------- settings ----------
export function getSetting(key: string): string {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? "";
}
export function setSetting(key: string, value: string) {
  getDb()
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(key, value);
}

// ---------- 演示种子（上线开关：settings.seed_done）----------
export function ensureSeed() {
  const db = getDb();
  if (getSetting("seed_done") === "1") return;

  const hash = crypto.scryptSync("demo1234", "market-salt", 64).toString("hex");
  const u = db.prepare("INSERT INTO users (name, password_hash, persona) VALUES (?, ?, ?)").run(
    "店主本人",
    hash,
    JSON.stringify({
      budget_band: "100-500",
      prefer: "性价比、直订更省",
      avoid: "",
      habit: "周末出游，喜欢先看省多少钱",
    })
  );
  const uid = Number(u.lastInsertRowid);

  const l = db
    .prepare("INSERT INTO listings (owner_id, name, category, material, guarantee_text, active) VALUES (?, ?, ?, ?, ?, 1)")
    .run(uid, "洱海畔手作民宿", "general", JSON.stringify({ text: "海景民宿，步行 3 分钟到海边", images: [], video: "" }), "到店无房：赔一晚 + 补 200 元");
  const lid = Number(l.lastInsertRowid);
  const items = [
    [lid, "海景大床房", 468, 380, "晚"],
    [lid, "花园双床房", 398, 320, "晚"],
    [lid, "海景套房", 688, 560, "晚"],
  ];
  for (const it of items) {
    db.prepare("INSERT INTO items (listing_id, name, ref_price, base_price, unit) VALUES (?, ?, ?, ?, ?)").run(...it);
  }

  setSetting("seed_done", "1");
}

// ---------- 信誉（宪法：诈骗成本>诈骗收益，事件只来自真实订单）----------
export function creditAdjust(userId: number, delta: number, reason: string) {
  const db = getDb();
  db.prepare("INSERT INTO credit_events (user_id, delta, reason) VALUES (?, ?, ?)").run(userId, delta, reason);
  db.prepare("UPDATE users SET credit = MAX(350, MIN(950, credit + ?)) WHERE id = ?").run(delta, userId);
}

export { LAW };
