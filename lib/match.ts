import { getDb, getSetting } from "./db";
import { directPrice, catOf } from "./law";
import type { BuyerBrief } from "./brief";
import { reqKey } from "./brief";

// ============ 画像驱动推荐（模块2：排序逻辑在主人自己的 Agent 里，不在任何中心）============

export interface BuyerProfile {
  budget_band?: string;
  prefer?: string;
  avoid?: string;
  habit?: string;
}

export function profileOf(userId: number): BuyerProfile {
  const row = getDb().prepare("SELECT persona FROM users WHERE id = ?").get(userId) as
    | { persona: string }
    | undefined;
  try {
    return JSON.parse(row?.persona ?? "{}") as BuyerProfile;
  } catch {
    return {};
  }
}

export interface MatchResult {
  listing_id: number;
  listing_name: string;
  item_id: number;
  item_name: string;
  category: string;
  ref_price: number;
  base_price: number;
  direct: number; // 直订价
  unit: string;
  guarantee_text: string;
  score: number;
  reason: string;
  instance_url: string;
  remote_ref: string;
}

// 需求卡匹配结果：逐条要求命中/未命中明说（宪法：诚实呈现——不靠分数糊弄主人）
export interface BriefMatch extends MatchResult {
  hits: string[]; // 命中的要求
  misses: string[]; // 未命中的要求（商品卡里没提到，明说，不装懂）
  within_budget: boolean; // 直订价是否在主人支付红线内
}

// 全市场检索（本节点全部在售出售物）+ 按画像打分。没有竞价排名——排序在主人侧
export function matchMarket(intent: string, profile: BuyerProfile): MatchResult[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT l.id AS listing_id, l.name AS listing_name, l.category, l.guarantee_text,
              l.active, l.instance_url, l.remote_ref,
              i.id AS item_id, i.name AS item_name, i.ref_price, i.base_price, i.unit
       FROM listings l JOIN items i ON i.listing_id = l.id
       WHERE l.active = 1 AND i.active = 1`
    )
    .all() as {
    listing_id: number;
    listing_name: string;
    category: string;
    guarantee_text: string;
    active: number;
    instance_url: string;
    remote_ref: string;
    item_id: number;
    item_name: string;
    ref_price: number;
    base_price: number;
    unit: string;
  }[];

  // 预算上限：画像预算带优先，intent 中的"预算 X"覆盖
  const bandMax = Number(profile.budget_band?.match(/(\d+)\s*-\s*(\d+)/)?.[2] ?? 0);
  const sayMax = Number(intent.match(/预算[^0-9]*(\d+)/)?.[1] ?? 0);
  const cap = sayMax || bandMax || Number.MAX_SAFE_INTEGER;

  const results = rows
    .map((r) => {
      const dp = directPrice(r.ref_price, 0.10, r.base_price);
      let score = 0;
      const reasons: string[] = [];
      // 名称/意图命中
      if (intent.includes(r.item_name.slice(0, 2)) || r.item_name.includes(intent.slice(0, 2))) {
        score += 5;
        reasons.push("匹配你说的品类");
      }
      // 价格贴合预算/偏好
      if (dp <= cap) {
        score += 4;
        reasons.push(`直订 ¥${dp} 在你的预算带内`);
      } else {
        score -= 2;
      }
      if (profile.prefer?.includes("省") || profile.prefer?.includes("性价比")) {
        const save = Math.round((r.ref_price - dp) * 100) / 100;
        score += save > 0 ? 2 : 0;
        if (save > 0) reasons.push(`比平台省 ¥${save}`);
      }
      // 忌讳排除
      if (profile.avoid && (r.item_name.includes(profile.avoid) || intent.includes(profile.avoid))) score -= 10;
      const cat = catOf(r.category);
      return {
        listing_id: r.listing_id,
        listing_name: r.listing_name,
        item_id: r.item_id,
        item_name: r.item_name,
        category: r.category,
        ref_price: r.ref_price,
        base_price: r.base_price,
        direct: dp,
        unit: r.unit,
        guarantee_text: r.guarantee_text,
        score,
        reason: reasons.slice(0, 2).join("，"),
        instance_url: r.instance_url,
        remote_ref: r.remote_ref,
      };
    })
    .filter((r) => r.score > 0 && r.reason.includes("匹配你说的品类")) // 诚实呈现：意图必须命中品类，纯预算凑数不算候选
    .sort((a, b) => b.score - a.score);
  return results;
}

// ══════ 需求卡匹配（模块2.5：买方需求卡 ↔ 卖方商品卡逐条对照）══════
// 命中/未命中逐条明说；预算红线外的候选照展但标「超红线」，绝不自动越过（宪法：越权必批）

// 品类命中（诚实门）：需求 what 与商品名双向 2 字重叠
function catHit(what: string, ...names: string[]): boolean {
  const w = what.trim();
  if (w.length < 2) return false;
  return names.some((n) => n && (n.includes(w.slice(0, 2)) || w.includes(n.slice(0, 2))));
}

// ── 归一层（万能卡的「属性对齐」最小实现，纯规则、可解释）──
// 同义组：两张卡说法不同但概念相同（「轻薄」≈「便携」），对上即命中并注明按同义对上
const SYN_GROUPS: string[][] = [
  ["轻薄", "轻便", "便携", "超轻"],
  ["九成新", "9成新", "95新", "几乎全新"],
  ["全新", "未拆封", "未拆", "未开封", "未开封"],
  ["静音", "安静", "无声"],
  ["带窗", "有窗", "窗户"],
  ["黑色", "黑"],
  ["白色", "白"],
  ["银色", "银", "银灰"],
];
function synHit(key: string, card: string): string | null {
  if (key && card.includes(key)) return key;
  for (const g of SYN_GROUPS) {
    if (g.some((w) => key.includes(w)) && g.some((w) => card.includes(w))) return `${key}（按同义对上）`;
  }
  return null;
}

// ── 用途翻译路（目标 → 规格线索）──
// 主人说目标（能打英雄联盟），商品卡写规格（GTX/16G）——中间靠词典接；对不上就是没证据，明说不装懂
const USAGE_SPEC: Record<string, string[]> = {
  "英雄联盟": ["LOL", "英雄联盟", "游戏", "GTX", "RTX", "1650", "3050", "核显"],
  "lol": ["LOL", "英雄联盟", "游戏", "GTX", "RTX", "1650", "3050", "核显"],
  "游戏": ["游戏", "GTX", "RTX", "独显", "高刷", "3050"],
  "写文档": ["办公", "轻薄", "i3", "i5", "R5", "商务"],
  "办公": ["办公", "轻薄", "商务", "i3", "i5", "R5"],
  "剪辑": ["剪辑", "视频", "RTX", "独显", "16G"],
  "设计": ["设计", "绘图", "独显", "RTX", "高色域"],
  "送人": ["礼品", "全新", "包装", "礼盒"],
  "送礼": ["礼品", "全新", "包装", "礼盒"],
  "自用": ["日常", "自用"],
};
function usageHit(goal: string, card: string): string | null {
  const g = goal.toLowerCase().trim();
  if (!g) return null;
  if (card.toLowerCase().includes(g)) return `${goal}（商品卡原文对上）`;
  const hints = USAGE_SPEC[g];
  if (hints?.some((h) => card.toLowerCase().includes(h.toLowerCase()))) return `${goal}（按用途对上规格线索）`;
  return null;
}

export function matchForBrief(brief: BuyerBrief, profile: BuyerProfile): BriefMatch[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT l.id AS listing_id, l.name AS listing_name, l.category, l.guarantee_text, l.material,
              l.active, l.instance_url, l.remote_ref,
              i.id AS item_id, i.name AS item_name, i.ref_price, i.base_price, i.unit
       FROM listings l JOIN items i ON i.listing_id = l.id
       WHERE l.active = 1 AND i.active = 1`
    )
    .all() as Array<{
    listing_id: number;
    listing_name: string;
    category: string;
    guarantee_text: string;
    material: string;
    instance_url: string;
    remote_ref: string;
    item_id: number;
    item_name: string;
    ref_price: number;
    base_price: number;
    unit: string;
  }>;

  const out: BriefMatch[] = [];
  for (const r of rows) {
    if (!catHit(brief.what ?? "", r.item_name, r.listing_name)) continue; // 诚实门：品类不命中不进候选
    // 商品卡原文（名称+成色素材+承诺）——要求逐条对照这里
    let materialText = "";
    try {
      materialText = String((JSON.parse(r.material || "{}") as { text?: string }).text ?? "");
    } catch {
      materialText = "";
    }
    const card = `${r.item_name} ${r.listing_name} ${materialText} ${r.guarantee_text}`;
    const hits: string[] = [];
    const misses: string[] = [];
    let hitWeight = 0;
    let usageCredited = false;
    for (const req of brief.requirements) {
      const key = reqKey(req);
      const h = synHit(key, card);
      if (h) {
        hits.push(h);
        hitWeight += 2;
        continue;
      }
      // 用途翻译路兜底：要求/用途里的目标词按规格线索再试一次
      const pool = `${brief.usage ?? ""} ${req}`.toLowerCase();
      const goalKey = Object.keys(USAGE_SPEC).find((k) => pool.includes(k));
      const gh = goalKey ? usageHit(goalKey, card) : null;
      if (gh) {
        hits.push(gh);
        hitWeight += 4; // 目标维度权重最高（宪法：先保主人的目的，再看参数）
        usageCredited = true;
      } else misses.push(req);
    }
    // 用途维度独立记一票（要求里没提到用途时）：goal 语言直对商品卡原文，翻译路兜底
    if (brief.usage && !usageCredited) {
      const k = Object.keys(USAGE_SPEC).find((k) => brief.usage!.toLowerCase().includes(k)) ?? brief.usage;
      const uh = usageHit(k, card);
      if (uh) {
        hits.push(uh);
        hitWeight += 4;
      }
    }
    const dp = directPrice(r.ref_price, 0.10, r.base_price);
    const within = brief.max_price !== undefined && dp <= brief.max_price;
    const score = 5 + hitWeight + (within ? 4 : 0) - misses.length;
    out.push({
      listing_id: r.listing_id,
      listing_name: r.listing_name,
      item_id: r.item_id,
      item_name: r.item_name,
      category: r.category,
      ref_price: r.ref_price,
      base_price: r.base_price,
      direct: dp,
      unit: r.unit,
      guarantee_text: r.guarantee_text,
      score,
      reason: [hits.length ? `命中要求 ×${hits.length}` : "", within ? "红线内" : "超红线"].filter(Boolean).join(" · "),
      instance_url: r.instance_url,
      remote_ref: r.remote_ref,
      hits,
      misses,
      within_budget: within,
    });
  }
  // 排序：命中多 → 红线内优先
  out.sort((a, b) => b.score - a.score);
  return out;
}

// ── 市场价带（预算开放的补充）：主人不知道预算时不逼数字，把真实在售价摆出来当参考 ──
export function priceBandOf(what: string): { low: number; high: number; n: number } | null {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT l.name AS listing_name, i.name AS item_name, i.ref_price, i.base_price
       FROM listings l JOIN items i ON i.listing_id = l.id
       WHERE l.active = 1 AND i.active = 1`
    )
    .all() as Array<{ listing_name: string; item_name: string; ref_price: number; base_price: number }>;
  const ps = rows
    .filter((r) => catHit(what, r.item_name, r.listing_name))
    .map((r) => directPrice(r.ref_price, 0.1, r.base_price))
    .sort((a, b) => a - b);
  if (ps.length === 0) return null;
  return { low: ps[0], high: ps[ps.length - 1], n: ps.length };
}

// 对等节点发现（点对点网络的自由交易）：读登记表快照里对方的在售清单，远端商品成为候选。
// 只是候选——成交谈判走 a2a/0.2，对方底价红线在对方节点代码级锁死
export function remoteMatches(intent: string, profile: BuyerProfile): MatchResult[] {
  const rows = getDb()
    .prepare("SELECT url, summary FROM peers ORDER BY last_seen DESC LIMIT 20")
    .all() as { url: string; summary: string }[];
  const bandMax = Number(profile.budget_band?.match(/(\d+)\s*-\s*(\d+)/)?.[2] ?? 0);
  const sayMax = Number(intent.match(/预算[^0-9]*(\d+)/)?.[1] ?? 0);
  const cap = sayMax || bandMax || Number.MAX_SAFE_INTEGER;

  const out: MatchResult[] = [];
  for (const row of rows) {
    let s: { reachable?: boolean; node?: string; listings?: { ref: number; name: string; category: string; guarantee: string; item_id: number; item_name: string; refPrice: number; basePrice: number; unit: string }[] } = {};
    try {
      s = JSON.parse(row.summary);
    } catch {
      continue;
    }
    if (!s.reachable || !Array.isArray(s.listings)) continue;
    for (const l of s.listings) {
      const dp = directPrice(l.refPrice, 0.10, l.basePrice);
      let score = 0;
      const reasons: string[] = [];
      if (
        intent.includes(l.item_name.slice(0, 2)) ||
        l.item_name.includes(intent.slice(0, 2)) ||
        intent.includes(l.name.slice(0, 2))
      ) {
        score += 5;
        reasons.push("匹配你说的品类");
      }
      if (dp <= cap) {
        score += 4;
        reasons.push(`直订 ¥${dp} 在你的预算带内`);
      }
      if (profile.avoid && (l.item_name.includes(profile.avoid) || l.name.includes(profile.avoid))) score -= 10;
      if (score <= 0 || !reasons.includes("匹配你说的品类")) continue; // 诚实呈现：意图必须命中品类
      out.push({
        listing_id: 0, // 远端商品本节点无实体行，订单落库时记 0，商品名/承诺随订单存
        listing_name: l.name,
        item_id: l.item_id,
        item_name: l.item_name,
        category: l.category,
        ref_price: l.refPrice,
        base_price: l.basePrice,
        direct: dp,
        unit: l.unit,
        guarantee_text: l.guarantee || "以对方节点商品卡承诺为准",
        score,
        reason: `${reasons.slice(0, 2).join("，")} · 来自对等节点 ${s.node ?? row.url}`,
        instance_url: row.url,
        remote_ref: String(l.ref),
      });
    }
  }
  return out;
}

// 不确定性判定（宪法：越权必批的买家侧对称）——命中任何一条 → 出审批卡而非自动买
export function needsBuyerApproval(
  userId: number,
  intent: string,
  profile: BuyerProfile,
  top: MatchResult,
  all: MatchResult[]
): { need: boolean; title: string; options: string[] } {
  // 1) 候选不唯一且分数接近
  const rival = all.find((r) => r.item_id !== top.item_id && top.score - r.score <= 1);
  if (rival) {
    return {
      need: true,
      title: `有两个都挺符合你的：${top.listing_name}·${top.item_name}（¥${top.direct}）和 ${rival.listing_name}·${rival.item_name}（¥${rival.direct}）。选哪个？`,
      options: [`${top.listing_name}·${top.item_name}`, `${rival.listing_name}·${rival.item_name}`],
    };
  }
  // 2) 超出画像预算带
  const bandMax = Number(profile.budget_band?.match(/(\d+)\s*-\s*(\d+)/)?.[2] ?? 0);
  const sayMax = Number(intent.match(/预算[^0-9]*(\d+)/)?.[1] ?? 0);
  if (!sayMax && bandMax && top.direct > bandMax) {
    return {
      need: true,
      title: `${top.item_name} 直订 ¥${top.direct}，超出了你平时的预算带（${profile.budget_band}）。确认要吗？`,
      options: ["确认要", "算了"],
    };
  }
  // 3) 首次购买该类目（历史无此成交）
  const seen = getDb()
    .prepare("SELECT COUNT(*) AS c FROM orders WHERE buyer_user_id = ? AND item_name LIKE ?")
    .get(userId, `%${top.item_name.slice(0, 2)}%`) as { c: number };
  if (seen.c === 0 && !sayMax) {
    return {
      need: true,
      title: `这是我们第一次为你买「${top.item_name}」这类东西——¥${top.direct}，房款走托管。确认吗？`,
      options: ["确认，买", "先不买"],
    };
  }
  return { need: false, title: "", options: [] };
}
