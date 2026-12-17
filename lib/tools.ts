// 工具目录扩容：网内行情 / 比价 / 物流 / 互联网行情（诚实边界：只用真数据，没接的通道直说）
// 市场行动工具（需求卡/开找/账本/货架）：宪法硬约束全部住在工具内部，对话层（LLM）只管决策与表达
import { getDb } from "./db";
import { directPrice } from "./law";
import { webMarketResearch, searchReady } from "./search";
import { queryCarrierTrace, carrierReady } from "./carrier";
import { loadBrief, saveBrief, type BuyerBrief } from "./brief";
import { matchForBrief, profileOf } from "./match";
import { commitFind } from "./purchase";
import { briefSpec, ledgerSpec, listingsSpec } from "./genui";

export interface Quote {
  source: string; // 本节点 / 对等节点名
  listing: string;
  item: string;
  ref_price: number;
  direct: number;
  base_price: number;
  unit: string;
  guarantee: string;
  remote?: boolean;
}

// 意图词元：剥掉功能词，剩下的按 2 字滑窗匹配商品名
function tokens(q: string): string[] {
  const t = q
    .replace(/帮我|比比|比一比|价格|行情|市场|多少|网上|全网|一下|看看|查查|搜索|买|的/g, "")
    .trim();
  if (!t) return [];
  const out: string[] = [];
  for (let i = 0; i + 2 <= t.length; i++) out.push(t.slice(i, i + 2));
  return Array.from(new Set(out));
}

function hit(name: string, toks: string[]): boolean {
  return toks.some((tk) => name.includes(tk));
}

// 全部报价（本节点在售 + 已登记对等节点的快照在售）
function allQuotes(query: string): Quote[] {
  const toks = tokens(query);
  if (!toks.length) return [];
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT l.name AS listing_name, l.guarantee_text, l.instance_url,
              i.name AS item_name, i.ref_price, i.base_price, i.unit
       FROM listings l JOIN items i ON i.listing_id = l.id
       WHERE l.active = 1 AND i.active = 1`
    )
    .all() as {
    listing_name: string; guarantee_text: string; instance_url: string;
    item_name: string; ref_price: number; base_price: number; unit: string;
  }[];
  const quotes: Quote[] = rows
    .filter((r) => hit(r.item_name, toks) || hit(r.listing_name, toks))
    .map((r) => ({
      source: "本节点",
      listing: r.listing_name,
      item: r.item_name,
      ref_price: r.ref_price,
      direct: directPrice(r.ref_price, 0.10, r.base_price),
      base_price: r.base_price,
      unit: r.unit,
      guarantee: r.guarantee_text,
      remote: Boolean(r.instance_url),
    }));
  // 对等节点：登记表快照（登记时刻的在售，实价以谈判握手为准——诚实标注）
  const peers = db
    .prepare("SELECT url, summary FROM peers ORDER BY last_seen DESC LIMIT 20")
    .all() as { url: string; summary: string }[];
  for (const p of peers) {
    try {
      const s = JSON.parse(p.summary) as {
        reachable?: boolean; node?: string;
        listings?: { name: string; guarantee: string; item_name: string; refPrice: number; basePrice: number; unit: string }[];
      };
      if (!s.reachable || !Array.isArray(s.listings)) continue;
      for (const l of s.listings) {
        if (hit(l.item_name, toks) || hit(l.name, toks)) {
          quotes.push({
            source: `对等节点 ${s.node ?? p.url}`,
            listing: l.name,
            item: l.item_name,
            ref_price: l.refPrice,
            direct: directPrice(l.refPrice, 0.10, l.basePrice),
            base_price: l.basePrice,
            unit: l.unit,
            guarantee: l.guarantee || "以对方节点商品卡承诺为准",
            remote: true,
          });
        }
      }
    } catch {
      continue;
    }
  }
  return quotes;
}

function stats(quotes: Quote[]): { n: number; min: number; median: number; max: number } {
  if (!quotes.length) return { n: 0, min: 0, median: 0, max: 0 };
  const ds = quotes.map((q) => q.direct).sort((a, b) => a - b);
  const mid = Math.floor(ds.length / 2);
  return {
    n: ds.length,
    min: ds[0],
    median: ds.length % 2 ? ds[mid] : Math.round(((ds[mid - 1] + ds[mid]) / 2) * 100) / 100,
    max: ds[ds.length - 1],
  };
}

// 全网行情（网内真数据 + 快照诚实标注；互联网搜索配置状态动态反映在 note 里）
export function searchNetwork(query: string): { quotes: Quote[]; stats: ReturnType<typeof stats>; note: string } {
  const quotes = allQuotes(query);
  return {
    quotes,
    stats: stats(quotes),
    note: searchReady()
      ? "来源：本节点在售 + 已登记对等节点的在售快照（登记时刻的价格；成交实价以谈判握手那一刻为准）。想看节点之外的互联网行情，用 web_market_research 去搜。"
      : "来源：本节点在售 + 已登记对等节点的在售快照（登记时刻的价格；成交实价以谈判握手那一刻为准）。全网（节点之外的互联网）行情搜索需要另行配置搜索服务 Key，未配置前我不编数。",
  };
}

// 比价：同品直订价排序， winner 加承诺随行
export function comparePrices(query: string): { quotes: Quote[]; stats: ReturnType<typeof stats>; cheapest?: Quote; note: string } {
  const quotes = [...allQuotes(query)].sort((a, b) => a.direct - b.direct);
  return {
    quotes,
    stats: stats(quotes),
    cheapest: quotes[0],
    note: quotes.length
      ? "比价范围：本节点 + 对等节点快照。便宜之外记得看赔付承诺——承诺随商品卡随行。"
      : "没搜到符合的，我不编价格。",
  };
}

// 物流：手动登记 + 承运商官方轨迹（快递鸟接了就查真的，没接直说——不编轨迹）
export async function getShipment(orderId: number): Promise<Record<string, unknown> | null> {
  const row = getDb()
    .prepare("SELECT * FROM shipments WHERE order_id = ? ORDER BY id DESC LIMIT 1")
    .get(orderId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const manualEvents = JSON.parse(String(row.events ?? "[]")) as unknown[];
  if (!carrierReady()) {
    return {
      ...row,
      events: manualEvents,
      note: "承运商官方查询没接上（快递鸟 Key 未配置），物流状态来自主人/店家的手动更新——我不编运输轨迹。",
    };
  }
  // Key 在：官方轨迹 + 手动登记并存，状态以官方为准
  const trace = await queryCarrierTrace(String(row.carrier ?? ""), String(row.tracking_no ?? ""));
  return {
    ...row,
    events: [...trace.events, ...manualEvents], // 官方在前（新鲜），手动登记在后（补充）
    status: trace.ok && trace.status ? trace.status : row.status,
    official: trace.ok,
    note: trace.note,
  };
}

export async function recordShipment(
  orderId: number,
  carrier: string,
  trackingNo: string,
  status = "已发货"
): Promise<Record<string, unknown>> {
  const db = getDb();
  const order = db.prepare("SELECT id FROM orders WHERE id = ?").get(orderId) as { id: number } | undefined;
  if (!order) throw new Error(`订单 #${orderId} 不存在——不假装记上了`);
  const old = db
    .prepare("SELECT id, events FROM shipments WHERE order_id = ? ORDER BY id DESC LIMIT 1")
    .get(orderId) as { id: number; events: string } | undefined;
  const events = old ? (JSON.parse(old.events || "[]") as unknown[]) : [];
  events.push({ at: new Date().toISOString().slice(0, 16).replace("T", " "), status, by: "主人/店家手动登记" });
  db.prepare(
    "INSERT INTO shipments (order_id, carrier, tracking_no, status, events) VALUES (?, ?, ?, ?, ?)"
  ).run(orderId, carrier, trackingNo, status, JSON.stringify(events));
  return (await getShipment(orderId)) as Record<string, unknown>;
}

// LLM 工具目录（function calling 协议层）
export const TOOL_SCHEMAS: unknown[] = [
  {
    type: "function",
    function: {
      name: "remove_listing",
      description:
        "下架/删除主人的出售物（软删除：记录保留，仅停止在售与检索）。只处理主人自己的商品；批量下架会被诚实拒绝。主人说「下架/删掉/不再卖某物」时调用。",
      parameters: {
        type: "object",
        properties: {
          id: { type: "number", description: "出售物编号（主人说编号时用）" },
          name: { type: "string", description: "商品名（支持模糊匹配）" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_network",
      description: "网内行情：查某商品在本节点与对等节点快照里的全部报价与统计（min/median/max）。",
      parameters: { type: "object", properties: { query: { type: "string", description: "商品关键词" } }, required: ["query"] },
    },
  },
  {
    type: "function",
    function: {
      name: "compare_prices",
      description: "比价：同品按直订价升序排序，给出最便宜者及其赔付承诺。",
      parameters: { type: "object", properties: { query: { type: "string", description: "商品关键词" } }, required: ["query"] },
    },
  },
  {
    type: "function",
    function: {
      name: "web_market_research",
      description:
        searchReady()
          ? "互联网行情：搜索全网（节点之外的互联网）某商品的价格与行情信息，返回带来源链接的结果（Tavily 或火山方舟联网搜索自动选择）。"
          : "互联网行情（未配置搜索服务，调用会返回诚实提示）：方舟端点 + LLM Key 可自动联网搜索，或填 Tavily Key；未配置时只可查网内报价。",
      parameters: { type: "object", properties: { query: { type: "string", description: "商品关键词" } }, required: ["query"] },
    },
  },
  {
    type: "function",
    function: {
      name: "get_shipment",
      description: "查某订单的物流记录（单号/承运方/状态/事件）；快递鸟 Key 已配置时附官方实时轨迹。",
      parameters: { type: "object", properties: { order_id: { type: "number" } }, required: ["order_id"] },
    },
  },
  {
    type: "function",
    function: {
      name: "record_shipment",
      description: "登记发货：订单、承运方、运单号。登记后快递鸟 Key 已配置时可查官方轨迹，未配置时为手动登记状态。",
      parameters: {
        type: "object",
        properties: { order_id: { type: "number" }, carrier: { type: "string" }, tracking_no: { type: "string" } },
        required: ["order_id", "carrier", "tracking_no"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "draft_buyer_brief",
      description:
        "把主人的购买需求梳理成需求卡（要什么/用途/硬性要求/预算上限）。主人表达想买什么、补充要求时调用；预算上限（支付红线）主人没说就别填，主人明说不知道预算就传 budget_open=true；工具会返回需要追问的字段——把追问转告主人。",
      parameters: {
        type: "object",
        properties: {
          what: { type: "string", description: "想买的东西名称" },
          usage: { type: "string", description: "主人说的用途/目标（如 能打英雄联盟、写文档、送人）。没说就不填" },
          requirements: { type: "array", items: { type: "string" }, description: "主人明说的硬性要求，逐条原话记录（如 九成新、带窗）。没说就空数组" },
          max_price: { type: "number", description: "主人明说的预算上限/最多愿意出（元）。主人没说绝不填，绝不估" },
          budget_open: { type: "boolean", description: "主人明说不知道预算/先看便宜的才为 true（预算开放，成交前必经主人拍板）" },
          qty: { type: "number", description: "数量" },
          when: { type: "string", description: "什么时候要（如 明天、15号）" },
          auto_pay: { type: "boolean", description: "主人明说「直接付/满意就付」才为 true" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "find_matches",
      description: "按主人的需求卡全市场逐条比对（本节点+对等节点），返回每个候选命中/未命中哪些要求。主人想先看看有什么货、还没决定买时调用。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "request_purchase",
      description:
        "主人确认开找/确认要买后调用：按需求卡比对并推进交易（无货诚实告知 / 不确定出审批卡等主人拍板 / 权限内自动成交）。主人没点头确认前绝不调用。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_ledger",
      description: "查主人的今日账本（成交额/托管中/让利/按商品分布）。主人问卖了多少、账本、报表时调用。",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_listings",
      description: "查主人当前全部在售商品货架。主人问在售什么、商品列表、卖什么时调用。",
      parameters: { type: "object", properties: {} },
    },
  },
];

// 需求卡合并（LLM 抽取的字段 → 持久化）：红线字段只在主人明说时才写入；预算开放也是主人亲自说的
function mergeBrief(userId: number, args: Record<string, unknown>): { brief_state: string; missing: string[]; brief: BuyerBrief; prompt_for_user?: string; spec?: object } {
  const cur: BuyerBrief = loadBrief(userId) ?? { requirements: [], done: false };
  const w = String(args.what ?? "").trim();
  if (w.length >= 2 && w.length <= 20) cur.what = w;
  if (!cur.usage) {
    const u = String(args.usage ?? "").trim();
    if (u.length >= 2 && u.length <= 20) cur.usage = u;
  }
  for (const r of Array.isArray(args.requirements) ? (args.requirements as unknown[]) : []) {
    const s = String(r).trim();
    if (s.length >= 2 && s.length <= 20 && !cur.requirements.includes(s)) cur.requirements.push(s);
  }
  if (cur.max_price === undefined) {
    const mp = Math.min(Number(args.max_price) || 0, 9_999_999);
    if (mp > 0) cur.max_price = mp;
  }
  if (args.budget_open === true) cur.budget_open = true;
  if (!cur.qty) cur.qty = Math.min(Number(args.qty) || 0, 999) || undefined;
  if (!cur.when) {
    const w2 = String(args.when ?? "").trim();
    if (w2.length >= 1 && w2.length <= 16) cur.when = w2;
  }
  if (args.auto_pay === true) cur.auto_pay = true;
  cur.done = Boolean(cur.what && (cur.max_price || cur.budget_open));
  saveBrief(userId, cur);
  const missing: string[] = [];
  if (!cur.what) missing.push("what");
  if (!cur.max_price && !cur.budget_open) missing.push("max_price");
  const out: ReturnType<typeof mergeBrief> = {
    brief_state: cur.done ? "ready" : "incomplete",
    missing,
    brief: cur,
  };
  if (!cur.what) out.prompt_for_user = "想买什么？一句话就行——后面的要求、预算我来帮你一条条梳理。";
  else if (!cur.max_price && !cur.budget_open)
    out.prompt_for_user = `「${cur.what}」最多愿意出多少？这是主人的支付红线，永远不能代填——请主人给个数；主人说不定预算就传 budget_open=true。有硬性要求（成色/规格/用途）也顺手问一句。`;
  if (cur.done) out.spec = briefSpec(cur);
  return out;
}

// 执行工具调用（返回 JSON 结果注入下一轮对话；物流/搜索走外部服务，天然异步）
export async function runTool(name: string, args: Record<string, unknown>, userId = 0): Promise<unknown> {
  switch (name) {
    case "remove_listing": {
      // 下架出售物（软删除）：只动主人自己的，批量请求诚实拒绝（危险操作不静默）
      if (!userId) return { ok: false, note: "没认出主人身份，下架没法办——重新登录再试。" };
      if (/全部|所有|都下架/.test(String(args.name ?? "")))
        return { ok: false, note: "批量下架是危险操作，我不能一口气全删——请说具体哪个商品，我一个一个来。" };
      const db = getDb();
      let row: { id: number; name: string } | undefined;
      if (args.id)
        row = db.prepare("SELECT id, name FROM listings WHERE id = ? AND owner_id = ?").get(Number(args.id), userId) as
          | { id: number; name: string }
          | undefined;
      else if (args.name)
        row = db.prepare("SELECT id, name FROM listings WHERE owner_id = ? AND name LIKE ? ORDER BY id DESC").get(userId, `%${args.name}%`) as
          | { id: number; name: string }
          | undefined;
      if (!row)
        return {
          ok: false,
          note: `在主人的出售物里没找到「${args.name ?? args.id ?? "?"}」——不假装删了。可以先问「我有几个出售物」看看货架，或把名字说准一点。`,
        };
      const off = db.prepare("UPDATE listings SET active = 0 WHERE id = ? AND owner_id = ?").run(row.id, userId);
      return {
        ok: Number(off.changes) > 0,
        id: row.id,
        name: row.name,
        note: `「${row.name}」（#${row.id}）已下架：不再在售、不可被检索。记录保留（交易历史与审计），不做物理删除。`,
      };
    }
    case "search_network":
      return searchNetwork(String(args.query ?? ""));
    case "compare_prices":
      return comparePrices(String(args.query ?? ""));
    case "web_market_research":
      return webMarketResearch(String(args.query ?? ""));
    case "get_shipment":
      return (
        (await getShipment(Number(args.order_id))) ?? {
          found: false,
          note: `订单 #${args.order_id} 没有物流记录——如实说，不编。`,
        }
      );
    case "record_shipment":
      return recordShipment(Number(args.order_id), String(args.carrier ?? ""), String(args.tracking_no ?? ""));
    case "draft_buyer_brief": {
      if (!userId) return { ok: false, note: "没认出主人身份——重新登录后我再帮你梳理需求。" };
      return mergeBrief(userId, args);
    }
    case "find_matches": {
      if (!userId) return { ok: false, note: "没认出主人身份——重新登录后我再帮你比。" };
      const brief = loadBrief(userId);
      if (!brief?.what) return { found: false, note: "手上还没有主人的需求卡——先用 draft_buyer_brief 把需求梳理成卡。" };
      const results = matchForBrief(brief, profileOf(userId));
      if (results.length === 0)
        return { found: false, what: brief.what, note: `全市场（本节点+对等节点）没有符合「${brief.what}」的——不假装有货，可以放宽要求再试。` };
      return {
        found: true,
        candidates: results.slice(0, 3).map((r) => ({
          item: r.item_name,
          listing: r.listing_name,
          direct: r.direct,
          unit: r.unit,
          hits: (r as { hits?: string[] }).hits ?? [],
          misses: (r as { misses?: string[] }).misses ?? [],
          within_budget: (r as { within_budget?: boolean }).within_budget ?? false,
          remote: Boolean(r.instance_url),
        })),
        note: "hits=商品卡原文对上的要求；misses=商品卡里没找到原文的（不是不行，是没证据）；红线外绝不会自动买。",
      };
    }
    case "request_purchase": {
      if (!userId) return { ok: false, note: "没认出主人身份——重新登录后我再办。" };
      return commitFind(userId, Number(args.conversation_id) || 0);
    }
    case "get_ledger": {
      if (!userId) return { ok: false, note: "没认出主人身份。" };
      return ledgerSpec(userId);
    }
    case "get_listings": {
      if (!userId) return { ok: false, note: "没认出主人身份。" };
      return listingsSpec(userId);
    }
    default:
      throw new Error(`未知工具 ${name}`);
  }
}
