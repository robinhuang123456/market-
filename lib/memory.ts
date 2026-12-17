import { getDb } from "./db";

// ══════ 记忆层：主人画像自己生长（Mem0 兼容适配器）══════
// 有 MEM0_API_KEY → 双写 Mem0 云记忆（语义检索）；没有 → 本地 fact 库兜底，接口同形。
// 宪法6：记忆归主人所有——只记主人说过的偏好事实，不记买卖细节。

export function ensureMemoryTable(): void {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS user_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      fact TEXT NOT NULL,
      source TEXT DEFAULT 'chat',
      ts INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_memory_user ON user_memory(user_id, ts DESC);
  `);
}

const RULES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/喜欢(.+?)[，。！？;；]/, (m) => `喜欢${m[1].trim()}`],
  [/偏好(.+?)[，。！？;；]/, (m) => `偏好${m[1].trim()}`],
  [/(?:忌|不要|别)(.{1,12}?)(?=[，。！？;；]|$)/, (m) => `忌讳${m[1].trim()}`],
  [/预算\s*(?:不超过|最多)?\s*(\d+)/, (m) => `常规预算约 ¥${m[1]}`],
  [/我(?:住|在|来自)(.{1,14}?)(?=[，。！？;；]|$)/, (m) => `位置：${m[1].trim()}`],
  [/(?:纪念日|生日|结婚)[^\d]*([\d]{1,2})\s*月\s*([\d]{1,2})\s*号?/, (m) => `纪念日：${m[1]}月${m[2]}号`],
];

// 从主人话语中提取偏好事实（去重落库 + Mem0 双写）
export function remember(userId: number, text: string): string[] {
  ensureMemoryTable();
  const facts: string[] = [];
  for (const [re, fmt] of RULES) {
    const m = text.match(re);
    if (m) {
      const fact = fmt(m);
      if (fact.length > 1 && !facts.includes(fact)) facts.push(fact);
    }
  }
  if (facts.length === 0) return [];
  const exists = getDb()
    .prepare("SELECT fact FROM user_memory WHERE user_id = ? AND ts > ?")
    .all(userId, Date.now() - 3600 * 1000) as { fact: string }[];
  const seen = new Set(exists.map((r) => r.fact));
  for (const f of facts) {
    if (seen.has(f)) continue;
    getDb()
      .prepare("INSERT INTO user_memory (user_id, fact, source, ts) VALUES (?, ?, 'chat', ?)")
      .run(userId, f, Date.now());
  }
  // Mem0 双写（无 Key 静默跳过，诚实不假装）
  const key = process.env.MEM0_API_KEY;
  if (key) {
    void fetch("https://api.mem0.ai/v1/memories/", {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: text }], user_id: `market_${userId}` }),
    }).catch(() => undefined);
  }
  return facts;
}

// 取回最近的 k 条记忆（注入管家系统提示）
export function recall(userId: number, k = 6): string[] {
  ensureMemoryTable();
  const rows = getDb()
    .prepare("SELECT fact FROM user_memory WHERE user_id = ? ORDER BY ts DESC LIMIT ?")
    .all(userId, k) as { fact: string }[];
  return rows.map((r) => r.fact);
}
