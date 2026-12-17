import { getDb } from "./db";
import { callLlm, llmReady } from "./agent";

// ══════ 买方需求访谈（与卖方上架访谈对称：碎片信息 → 需求卡 → 点头开找）══════
// 宪法对称：卖家的底价是红线，买家的预算上限同样是红线——都只能主人亲自定，Agent 永不代填。
// 拟稿双引擎：规则先行（快、稳、免 Key），规则接不住的长尾口语 → LLM 提取（只提取明说的，绝不编造）。

export interface BuyerBrief {
  what?: string; // 买什么（品类/物品名）
  usage?: string; // 用途/目标（万能卡的「目标」维度：能打英雄联盟、写文档、送人…）
  requirements: string[]; // 硬性要求（成色/规格/颜色/位置…），逐条对照商品卡
  max_price?: number; // 预算上限（主人的支付红线）
  budget_open?: boolean; // 主人明说不知道预算 → 卡标「预算开放」，找货时摆市场价带供挑选
  qty?: number;
  when?: string; // 什么时候要（日期/明天/X号）
  auto_pay?: boolean; // 主人明说「直接付/满意就付」才为 true
  confirmed?: boolean; // 主人点头「确认开找」后为 true（确认前接话都继续拼卡）
  done: boolean;
}

const BRIEF_TABLE = `
  CREATE TABLE IF NOT EXISTS buyer_briefs (
    user_id INTEGER PRIMARY KEY,
    payload TEXT NOT NULL,
    ts INTEGER
  );
`;

export function ensureBriefsTable(): void {
  getDb().exec(BRIEF_TABLE);
}

export function loadBrief(userId: number): BuyerBrief | null {
  ensureBriefsTable();
  const row = getDb().prepare("SELECT payload FROM buyer_briefs WHERE user_id = ?").get(userId) as
    | { payload: string }
    | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as BuyerBrief;
  } catch {
    return null;
  }
}

export function saveBrief(userId: number, b: BuyerBrief): void {
  ensureBriefsTable();
  getDb()
    .prepare("INSERT INTO buyer_briefs (user_id, payload, ts) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload, ts = excluded.ts")
    .run(userId, JSON.stringify(b), Date.now());
}

export function clearBrief(userId: number): void {
  ensureBriefsTable();
  getDb().prepare("DELETE FROM buyer_briefs WHERE user_id = ?").run(userId);
}

// 中文数字 → 阿拉伯数字（复用卖方访谈同款：价格提取专用，原文不动）
function cnToArabic(text: string): string {
  const digit: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const unit: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  return text.replace(/[零一二两三四五六七八九十百千万]+/g, (run, off: number) => {
    if (!/[一二两三四五六七八九十百千万]/.test(run)) return run;
    if (run.length === 1 && /[一二三四]/.test(run) && text[off + 1] === "手") return run;
    let total = 0, section = 0, num = 0;
    for (const ch of run) {
      if (ch in digit) num = digit[ch];
      else if (ch === "万") { section = (section + num) * 10000; total += section; section = 0; num = 0; }
      else { section += (num || 1) * unit[ch]; num = 0; }
    }
    return String(total + section + num);
  });
}

// 硬性要求词库：成色/规格/属性，命中即记一条（诚实对照商品卡，命中不命中都明说）
const REQ_RE =
  /(全?新|未拆封|未拆|无拆修|没修过|正品|行货|国行|港版|美版|[一二三四五六七八九]成新|几乎没用|偶尔用|成色\S{0,6}|屏幕\S{0,8}|电池\S{0,8}|颜色?\S{0,6}|黑色|白色|金色|银色|蓝色|红色|大床|双床| twin|含早|无烟|带窗|朝南|朝北|安静|高楼层|低楼层|近地铁|近\S{0,4}站|\d+(?:寸|英寸|G|GB|TB|ml|L|人|座|位|层|平))/;

export function reqKey(req: string): string {
  // 要求的核对关键词：取首个词库命中段（如「九成新」「带窗」「16G」），对照商品卡原文
  const m = req.match(REQ_RE);
  return (m?.[1] ?? req).trim();
}

// 从一句话提取碎片，合并进需求卡（能定的一律先定，主人只补红线）
export function ingestBrief(b: BuyerBrief, text: string): { brief: BuyerBrief; done: boolean } {
  const t = text.trim();
  const tn = cnToArabic(t);
  // 买什么：买/订/来 + 量词 + 名（剥掉「预算…」尾巴）；引号优先
  if (!b.what) {
    const q = t.match(/[「《"'“]([^」》"'”]{2,20})[」》"'”]/);
    if (q) b.what = q[1];
  }
  if (!b.what) {
    const n = t.match(/(?:买|订|来|要)(?:一)?[个辆件只张台套杯瓶份包]?\s*([^\s，。,；;？！?!]{2,14})/);
    if (n && !/^[¥\d.\s元]+$/.test(n[1])) {
      b.what = n[1]
        .replace(/(?:预算|最多|不超过|以内|封顶).*$/, "")
        .replace(/^(?:个|点|些)/, "")
        .trim() || undefined;
    }
  }
  // 仍然无名：第一段短语（剥掉买/想买前缀）
  if (!b.what) {
    const first = t.split(/[，,。；;\n]/)[0].trim().replace(/^(?:帮我|替我|想|要)?(?:买|订|来)(?:一)?[个辆件只张台套]?(?=[\u4e00-\u9fa5A-Za-z])/, "");
    if (first.length >= 2 && first.length <= 12 && !/^[¥\d.\s元]+$/.test(first) && !/^(?:帮我|替我|想买|订一个|来一份)/.test(first)) b.what = first;
  }
  // 预算上限（红线）：预算X / 最多X / 不超过X / X以内 / 封顶X / 愿意付X
  const cap =
    tn.match(/(?:预算|最多|不超过|不超|封顶|上限)[^\d]{0,4}¥?(\d+(?:\.\d+)?)/) ??
    tn.match(/¥?(\d+(?:\.\d+)?)\s*元?\s*(?:以内|以内搞定|以内拿下)/) ??
    tn.match(/(?:愿意(?:付|出|花)?|出价)\s*¥?(\d+(?:\.\d+)?)/);
  if (cap) b.max_price = Number(cap[1]);
  // 光秃一个数（红线追问后的回答「80」「150」）
  if (b.max_price === undefined) {
    const bareP = tn.match(/^¥?\s*(\d+(?:\.\d+)?)\s*元?$/);
    if (bareP) b.max_price = Number(bareP[1]);
  }
  // 数量
  const qn = tn.match(/(\d+)\s*(件|个|晚|张|份|间|杯|瓶|包|盒)/);
  if (qn) b.qty = Number(qn[1]);
  // 时间
  const wh = tn.match(/(?:明天|后天|大后天|周末|下周\S{0,3}|\d{1,2}\s*号|\d{4}-\d{2}-\d{2})/);
  if (wh) b.when = wh[1];
  // 自动付：主人明说才开
  if (/直接付|满意就付|自动付|看好了就付/.test(t)) b.auto_pay = true;
  // 用途/目标（目标语言直上卡）：「能打英雄联盟」「写文档」「送人」——买家只说目标，不逼他懂参数
  if (!b.usage) {
    const uPlay = t.match(/(?:能|可以|想|要)?(?:玩|打)\s*([A-Za-z\u4e00-\u9fa5·]{2,10}?)(?:流畅|不卡|游戏|的|，|,|。|；|;|！|!|？|\?|$)/);
    const uSet = t.match(/(写(?:文档|代码|文章|作业|论文|字)|办公|剪(?:视频|辑)|修图|设计|绘图|建模|学习|上网课|追剧|看视频|直播|做表|炒股|送人|送礼|自用|给孩子|给爸妈|给老人)/);
    const uTok = (uPlay?.[1] ?? uSet?.[1] ?? "").trim();
    if (uTok.length >= 2 && !/^(?:折|电话|招呼|算|车|包|字|卡|气|招呼)$/.test(uTok)) b.usage = uTok;
  }
  // 品名去目标前缀：「可以玩英雄联盟的笔记本电脑」→「笔记本电脑」（用途已上卡，前缀不污染品名）
  if (b.usage && b.what) {
    const esc = b.usage.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stripped = b.what.replace(new RegExp(`^(?:可以|能够|能|要|想)?(?:玩|打)?${esc}(?:的|玩)?`), "").trim();
    if (stripped.length >= 2) b.what = stripped;
  }
  // 预算开放：主人明说不知道预算 → 不逼数字，找货时摆市场价带（宪法：红线只能主人定，主人说不定就是开放）
  if (!cap && !b.max_price && /不知道|没想好|没定|不确定|你看着办|看着办|按市场|先看便宜的/.test(t)) b.budget_open = true;
  // 硬性要求：按标点切段，命中词库的段记一条（预算段/数量段不算要求）
  for (const seg of t.split(/[，,。；;！!？?\n]/)) {
    const s = seg.trim();
    if (s.length < 2 || s.length > 20) continue;
    if (/预算|最多|不超过|以内|封顶|直接付|自动付/.test(s)) continue;
    if (/^\d+\s*(件|个|晚|张|份|间|杯|瓶)$/.test(s)) continue;
    if (REQ_RE.test(s) && !b.requirements.includes(s)) b.requirements.push(s);
  }
  // 没有/不限：主人明说没硬要求
  if (/没有.{0,4}要求|没什么要求|没有硬性|不限|都行|随便/.test(t)) b.requirements = b.requirements.filter((r) => r.length > 0);
  // 「都行/随便」接在预算问句后是「预算开放」，不是「无要求」——两者兼容：开放了就不卡 done
  b.done = Boolean(b.what && (b.max_price || b.budget_open));
  return { brief: b, done: b.done };
}

// 真正缺的：买什么 / 预算红线（Agent 永不代填；主人明说不知道 → 预算开放，不逼数字）
function missingField(b: BuyerBrief): string | null {
  if (!b.what) return "想买什么？一句话就行——后面的要求、预算我来帮你一条条梳理。";
  if (!b.max_price && !b.budget_open)
    return `「${b.what}」最多愿意出多少？这是你的支付红线，我永远不会替你越过——给个数（比如回「80」）。不确定的话回「不知道，先看便宜的」，我把卡标成预算开放，找的时候把市场价摆给你挑。有硬性要求（成色/规格/用途）也顺手说，我逐条对照商品卡。`;
  return null;
}

// ---- LLM 驱动需求访谈：规则接不住的长尾口语 → 模型提取（只提取明说的）----
const BRIEF_TOOL = {
  type: "function",
  function: {
    name: "update_brief",
    description: "从主人买东西的话语中提取结构化需求。只提取主人明说的，没说的字段不填，绝不编造预算。",
    parameters: {
      type: "object",
      properties: {
        what: { type: "string", description: "想买的东西名称" },
        requirements: { type: "array", items: { type: "string" }, description: "主人明说的硬性要求，逐条原话记录（如 九成新、黑色、带窗）。没说就空数组" },
        max_price: { type: "number", description: "主人明说的预算上限/最多愿意出（元）。没说就不填，绝不估" },
        qty: { type: "number", description: "数量" },
        when: { type: "string", description: "什么时候要（如 明天、15号）" },
        usage: { type: "string", description: "主人说的用途/目标（如 能打英雄联盟、写文档、送人）。没说就不填" },
        auto_pay: { type: "boolean", description: "主人明说「直接付/满意就付」才为 true" },
      },
    },
  },
};

function saneWhat(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return s.length >= 2 && s.length <= 20 && !/^[\d\s¥元.]+$/.test(s) ? s : null;
}

export async function ingestBriefSmart(b: BuyerBrief, text: string): Promise<{ brief: BuyerBrief; done: boolean }> {
  const r1 = ingestBrief(b, text); // 规则先行
  if (r1.done || !llmReady()) return r1;
  try {
    const out = await callLlm(
      [
        { role: "system", content: "你是买方需求访谈助手。从主人的话里提取结构化需求：只提取主人明说的，没说的字段不填，绝不编造预算。主人没给预算时宁可不填。" },
        { role: "user", content: `当前需求卡：${JSON.stringify(b)}\n主人刚说：${text}` },
      ],
      [BRIEF_TOOL]
    );
    const a = out.toolCall?.name === "update_brief" ? (out.toolCall.args as Record<string, unknown>) : null;
    if (!a) return r1;
    const bb = r1.brief;
    if (!bb.what) {
      const w = saneWhat(a.what);
      if (w) bb.what = w;
    }
    if (bb.max_price === undefined) {
      const mp = Math.min(Number(a.max_price) || 0, 9_999_999);
      if (mp > 0) bb.max_price = mp;
    }
    if (!bb.qty) bb.qty = Math.min(Number(a.qty) || 0, 999) || undefined;
    if (!bb.when) {
      const w = String(a.when ?? "").trim();
      if (w.length >= 1 && w.length <= 16) bb.when = w;
    }
    if (!bb.usage) {
      const u = String(a.usage ?? "").trim();
      if (u.length >= 2 && u.length <= 20) bb.usage = u;
    }
    for (const req of Array.isArray(a.requirements) ? (a.requirements as unknown[]) : []) {
      const s = String(req).trim();
      if (s.length >= 2 && s.length <= 20 && !bb.requirements.includes(s)) bb.requirements.push(s);
    }
    if (a.auto_pay === true) bb.auto_pay = true;
    bb.done = Boolean(bb.what && (bb.max_price || bb.budget_open));
    return { brief: bb, done: bb.done };
  } catch {
    return r1; // LLM 失败不拦路：规则结果照常返回
  }
}

// 拟稿回复：能定的全定掉，主人只做「确认开找」或补要求
// band = 市场价带（chat 层用 priceBandOf 扫出来的真实在售价）：预算未定时摆给主人参考，不逼数字
export function briefReply(b: BuyerBrief, band?: { low: number; high: number; n: number } | null): string {
  if (!b.done) {
    const base = missingField(b) ?? "";
    if (band && !b.max_price && !b.budget_open) {
      return `「${b.what}」市面上现在 ${band.n} 个在售，最低 ¥${band.low}、最高 ¥${band.high}。\n${base}`;
    }
    return base;
  }
  const reqs = b.requirements.length ? `\n硬性要求（我会逐条对照商品卡，命中/不命中都告诉你）：\n${b.requirements.map((r) => `· ${r}`).join("\n")}` : "\n（暂无硬性要求——有的话现在补，开找后就按这张卡比对）";
  const usage = b.usage ? `\n用途：${b.usage}（找货时我会按用途对规格）` : "";
  const extra = [b.qty ? `${b.qty} 个` : "", b.when ? `${b.when}要` : "", b.auto_pay ? "看好了直接付" : ""].filter(Boolean).join(" · ");
  const hint = !b.usage && b.requirements.length === 0 ? "\n（顺带一句用途——比如「写文档」「打游戏」——我找货更准；不说就按这张卡直接找。）" : "";
  return `需求卡我替你拟好了，看一眼要不要改：\n【${b.what}】${b.max_price ? ` · 预算上限 ¥${b.max_price}（你的支付红线）` : " · 预算开放（成交前必经你拍板，我不越过）"}${usage}${extra ? ` · ${extra}` : ""}${reqs}${hint}\n\n回「确认开找」我就去全市场逐条比对；要改哪里直接说。`;
}
