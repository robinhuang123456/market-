import { getDb } from "./db";
import { generateCatalogPrompt } from "@tdesign-react/chat";

// ══════ GenUI 目录（约束层）：告诉 LLM 能生成哪些组件、props 是什么 ══════
// 组件名与渲染层 components/genui.tsx 的 registry 保持一致
export const MARKET_CATALOG = generateCatalogPrompt({
  name: "market-genui",
  components: {
    SalesLedger: {
      description:
        "今日账本卡片：成交额、托管金额、让利与逐商品条形图。主人问「销售额/利润/账本/报表/今天卖了多少」时生成。",
      props: {
        title: "string - 卡片标题",
        revenue: "number - 成交额合计（元）",
        escrowed: "number - 其中已托管付款金额（元）",
        saved: "number - 让利合计（锚价−成交，元）",
        orders: "number - 成交笔数",
        items: "Array<{name:string, amount:number}> - 按商品汇总的成交额，渲染为条形图",
      },
    },
    ApprovalCard: {
      description:
        "审批单：出价超出 Agent 权限、需要主人拍板时生成。渲染为带「批准成交/驳回」按钮的卡片。",
      props: {
        approvalId: "string - 审批 ID（approve/reject 时原样回传）",
        title: "string - 审批标题",
        lines: "Array<string> - 商品、对方出价、底价、差价等明细行",
        highlight: "string - 需要主人注意的关键数字（如对方出价）",
      },
    },
    ListingDraft: {
      description:
        "商品卡草稿：上架访谈拼齐后的完整商品卡，带「确认上架/先放一放」按钮，commit 后才在售。",
      props: {
        listing_name: "string - 出售物名称",
        category: "string - general=通用商品 / hotel=酒店类目",
        guarantee_text: "string - 赔付承诺",
        items: "Array<{name:string, ref_price:number, base_price:number, unit?:string}> - 出售项与两价",
      },
    },
    ListingGrid: {
      description: "在售货架：主人当前全部在售商品一览。主人问「在售什么/商品列表/列出商品」时生成。",
      props: {
        title: "string - 货架标题",
        items: "Array<{name:string, ref_price:number, base_price:number, unit?:string, photos?:number}> - 每个在售项（photos=随卡图片数）",
      },
    },
    BuyerBriefCard: {
      description:
        "需求卡：买方访谈拼齐后的完整需求卡（要什么/硬要求/预算红线），带「确认开找」按钮。主人表达购买意图且信息齐时生成。",
      props: {
        what: "string - 想买什么",
        requirements: "Array<string> - 硬性要求逐条",
        max_price: "number - 预算上限（主人支付红线）",
        qty: "number - 数量",
        when: "string - 什么时候要",
        auto_pay: "boolean - 主人是否明说直接付",
      },
    },
    MatchCard: {
      description:
        "匹配卡：需求卡与全市场逐条比对的结果。每个候选明说命中哪些要求、哪些没命中（商品卡没提）、是否在预算红线内。主人确认开找后生成。",
      props: {
        what: "string - 需求",
        candidates: "Array<{listing:string, item:string, direct:number, unit?:string, hits:Array<string>, misses:Array<string>, within_budget:boolean, remote?:boolean}> - 候选列表",
        note: "string - 诚实说明（如部分要求商品卡没提到）",
      },
    },
    LogisticsCard: {
      description: "物流卡：订单的承运方/运单号/状态。物流 API 未接入，note 里保留诚实说明。",
      props: {
        order_id: "number - 订单号",
        carrier: "string - 承运方",
        tracking_no: "string - 运单号",
        status: "string - 状态（如 已发货）",
        note: "string - 诚实说明（必带）",
      },
    },
  },
  actions: {
    approve: { description: "批准审批单（按对方出价成交，钱进托管）" },
    reject: { description: "驳回审批单（守住底价）" },
    refresh: { description: "刷新账本数据" },
  },
  includeExample: true,
});

// ══════ Spec 构造（json-render 扁平结构：{ root, elements }）══════
type Spec = { root: string; elements: Record<string, unknown> };
const spec = (root: string, elements: Record<string, unknown>): Spec => ({ root, elements });

// ══════ 今日账本：真实订单聚合（本主人作为卖家的订单）══════
export function ledgerSpec(userId: number): { reply: string; spec: Spec; mood: string } {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT o.item_name AS name, o.ref_price AS ref, o.price AS price, o.qty AS qty,
              o.status AS status, p.amount AS amount, p.status AS pay_status
       FROM orders o
       JOIN listings l ON l.id = o.listing_id
       LEFT JOIN payments p ON p.order_id = o.id
       WHERE l.owner_id = ? AND o.status != 'cancelled'
       ORDER BY o.id DESC`
    )
    .all(userId) as Array<{
    name: string; ref: number; price: number; qty: number; status: string; amount: number | null; pay_status: string | null;
  }>;

  const by = new Map<string, number>();
  let revenue = 0, escrowed = 0, saved = 0;
  for (const r of rows) {
    const amt = Math.round(r.price * r.qty * 100) / 100;
    revenue += amt;
    saved += Math.max(0, Math.round((r.ref - r.price) * r.qty * 100) / 100);
    if (r.pay_status && ["paid_escrow", "settling", "settled"].includes(r.pay_status)) {
      escrowed += Math.round((r.amount ?? amt) * 100) / 100;
    }
    by.set(r.name, (by.get(r.name) ?? 0) + amt);
  }
  revenue = Math.round(revenue * 100) / 100;
  escrowed = Math.round(escrowed * 100) / 100;
  saved = Math.round(saved * 100) / 100;
  const items = [...by.entries()].map(([name, amount]) => ({ name, amount }));

  const reply = rows.length
    ? `成交 ${rows.length} 笔、成交额 ¥${revenue}，其中已托管 ¥${escrowed}，替你让利 ¥${saved}（相对锚价）。账本摊在卡片里，条越高卖得越多。`
    : "目前还没有成交记录。开单那一刻，账本会自己长出来——我不念假数。";

  return {
    mood: "proud",
    reply,
    spec: spec("ledger", {
      ledger: {
        type: "SalesLedger",
        props: {
          title: `今日账本 · ${rows.length} 笔成交`,
          revenue,
          escrowed,
          saved,
          orders: rows.length,
          items,
        },
      },
    }),
  };
}

// ══════ 待审批单：本主人最新未决审批（买/卖两侧对称）══════
export function approvalSpec(userId: number): { reply: string; spec: Spec; mood: string } | null {
  const db = getDb();
  const a = db
    .prepare("SELECT id, side, title, detail FROM approvals WHERE user_id = ? AND decision = '' AND side = 'buyer' ORDER BY ts DESC LIMIT 1")
    .get(userId) as { id: string; side: string; title: string; detail: string } | undefined;
  if (!a) return null;
  const highlight = a.detail.match(/¥?\d+/)?.[0] ?? "";
  return {
    mood: "ask",
    reply:
      a.side === "buyer"
        ? "这单我拿不准——审批单来了，卡片里直接批或驳。"
        : "对方出价超出了我的权限——审批单双手呈上，你来拍板。",
    spec: spec("ap", {
      ap: {
        type: "ApprovalCard",
        props: {
          approvalId: a.id,
          title: a.title,
          lines: [a.detail || a.title, a.side === "buyer" ? "类型：候选不确定（买家侧）" : "类型：出价越权（卖家侧）"],
          highlight,
        },
      },
    }),
  };
}

// ══════ 在售货架：主人的全部在售商品（真实 DB）══════
export function listingsSpec(userId: number): { reply: string; spec: Spec; mood: string } {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT l.id, l.name, l.category, l.material, l.guarantee_text,
              i.name AS item_name, i.ref_price, i.base_price, i.unit
       FROM listings l LEFT JOIN items i ON i.listing_id = l.id
       WHERE l.owner_id = ? AND l.active = 1
       ORDER BY l.id DESC, i.ref_price ASC`
    )
    .all(userId) as Array<{
    id: number; name: string; category: string; material: string; guarantee_text: string;
    item_name: string | null; ref_price: number | null; base_price: number | null; unit: string | null;
  }>;
  const items = rows
    .filter((r) => r.item_name)
    .map((r) => {
      let photos = 0;
      try {
        const m = JSON.parse(r.material || "{}") as { images?: string[] };
        photos = m.images?.length ?? 0;
      } catch {
        photos = 0;
      }
      return { name: r.item_name!, ref_price: r.ref_price ?? 0, base_price: r.base_price ?? 0, unit: r.unit ?? "件", photos };
    });
  const listings = new Set(rows.map((r) => r.id)).size;
  return {
    mood: "calm",
    reply: items.length
      ? `货架上有 ${listings} 个出售物、共 ${items.length} 个在售项，摊在卡片里了。想加货直接说，想撤哪个也直接说。`
      : "货架空着——对我说「卖 XX，最少 X 元」，或者拍张图发我，我帮你挂上去。",
    spec: spec("grid", {
      grid: { type: "ListingGrid", props: { title: `${listings} 个出售物`, items } },
    }),
  };
}

// ══════ 需求卡：买方访谈拟稿（确认开找才比对）══════
export function briefSpec(b: {
  what?: string;
  usage?: string;
  requirements: string[];
  max_price?: number;
  budget_open?: boolean;
  qty?: number;
  when?: string;
  auto_pay?: boolean;
}): Spec {
  return spec("brief", {
    brief: {
      type: "BuyerBriefCard",
      props: {
        what: b.what ?? "",
        usage: b.usage ?? "",
        requirements: b.requirements,
        max_price: b.max_price ?? 0,
        budget_open: b.budget_open ?? false,
        qty: b.qty ?? 1,
        when: b.when ?? "",
        auto_pay: b.auto_pay ?? false,
      },
    },
  });
}

// ══════ 匹配卡：逐条命中/未命中的透明比对 ══════
export function matchSpec(
  what: string,
  candidates: Array<{
    listing_name: string;
    item_name: string;
    direct: number;
    unit: string;
    hits?: string[];
    misses?: string[];
    within_budget?: boolean;
    instance_url?: string;
  }>
): Spec {
  const missCount = candidates.reduce((n, c) => n + (c.misses?.length ?? 0), 0);
  return spec("match", {
    match: {
      type: "MatchCard",
      props: {
        what,
        candidates: candidates.map((c) => ({
          listing: c.listing_name,
          item: c.item_name,
          direct: c.direct,
          unit: c.unit,
          hits: c.hits ?? [],
          misses: c.misses ?? [],
          within_budget: c.within_budget ?? false,
          remote: Boolean(c.instance_url),
        })),
        note: missCount
          ? "标 ✗ 的要求在对方商品卡里没找到原文——不是不行，是没证据。拿不准就直接问对方 Agent。"
          : "",
      },
    },
  });
}

// ══════ 意图 → viz（规则层，无 Key 时兜底）══════
export function emitViz(message: string, userId: number): { reply: string; spec: Spec; mood: string } | null {
  if (/在售|商品列表|列出.{0,6}商品|卖什么|我卖的东西|货架|出售物|几个.{0,6}(商品|出售)|多少.{0,6}(出售|商品)/.test(message))
    return listingsSpec(userId);
  if (/销售额|利润|账本|报表|流水|卖了多少|营业额/.test(message)) return ledgerSpec(userId);
  if (/审批|越权|想便宜|低价买|拍板/.test(message)) return approvalSpec(userId);
  return null;
}

// LLM 回复可能是纯 UI JSON（受 MARKET_CATALOG 约束）→ 识别为 viz（兼容 ``` 围栏与前后杂文）
export function parseSpec(text: string): Spec | null {
  const bare = text.replace(/```(?:json)?/gi, "").trim();
  const start = bare.indexOf("{");
  const end = bare.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(bare.slice(start, end + 1)) as Record<string, unknown>;
    if (j && typeof j === "object" && "root" in j && "elements" in j) return j as unknown as Spec;
  } catch {
    // 不是 JSON，正常文本
  }
  return null;
}
