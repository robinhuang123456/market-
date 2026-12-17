import { getDb } from "./db";
import { callLlm, llmReady } from "./agent";

// ============ 上架访谈（模块1：碎片信息 → 完整商品 → 标记在售）============
// 设计模式：Propose-and-Confirm（拟稿-确认）——Agent 主导，能替主人定一律先拟好；
// 只有主人的钱权（底价红线）必须主人亲自定。人只否决、微调、确认。

// 拟稿双引擎：配了 LLM Key → 模型抽取事实（口语/方言/乱序都能接）；
// 没 Key 或模型失手 → 规则正则兜底。钱数计算（折旧表/锚价垫付）只在代码里，模型不碰。

export interface InterviewDraft {
  listing_name?: string;
  category?: "general" | "hotel";
  guarantee_text?: string;
  notes?: string; // 成色/瑕疵/使用情况（挂进商品卡素材）
  photos?: string[]; // 主人上传的图片（挂商品卡）
  videos?: string[]; // 主人上传的视频（挂商品卡）
  items: { name?: string; ref_price?: number; base_price?: number; unit?: string; estNote?: string }[];
}

interface InterviewState {
  draft: InterviewDraft;
  done: boolean;
}

const DEFAULT_GUARANTEE = "货不对板，包退包赔";
const DEFAULT_GUARANTEE_HOTEL = "到店无房：赔一晚 + 补差价";

// 把所有能替主人定的都定掉（承诺/锚价/类目/单位/项名），只剩底价必须主人给
function ensureDefaults(d: InterviewDraft): void {
  if (d.items.length > 0) {
    for (const it of d.items) {
      if (!it.name) it.name = d.listing_name ?? "默认出售项";
      if (!it.base_price && it.ref_price) it.base_price = Math.round(it.ref_price * 0.85 * 10) / 10;
      if (!it.ref_price && it.base_price) it.ref_price = Math.round(it.base_price * 1.18 * 10) / 10;
      if (!it.unit) it.unit = d.category === "hotel" ? "晚" : "件";
    }
  }
  if (!d.guarantee_text) d.guarantee_text = d.category === "hotel" ? DEFAULT_GUARANTEE_HOTEL : DEFAULT_GUARANTEE;
}

// 真正缺的只有三样：名字、卖什么、底价（主人的钱权）
function missingField(d: InterviewDraft): string | null {
  if (!d.listing_name)
    return "先给它起个名——想不好直接回「随便」，我先用「闲置好物」占位，回头随时改。";
  if (d.items.length === 0)
    return `「${d.listing_name}」最少想卖多少？给个数就行（比如回「50」）——锚价、类目、承诺我都替你拟。顺手说说新旧程度，我一起写进卖点。`;
  const noBase = d.items.find((it) => !it.base_price);
  if (noBase)
    return `「${noBase.name ?? "它"}」最少想卖多少？这是你的红线，我永远不会替你击穿。没想好就先给个试探价（比如回「15」），挂出去随时能改。`;
  return null;
}

// 中文数字 → 阿拉伯数字（语音转写常出「二十元」「五千九百九十九买的」）。
// 只用于价格提取的副本；名字/承诺仍用原文，避免「二手帽子」被改成「2手帽子」。
function cnToArabic(text: string): string {
  const digit: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const unit: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  return text.replace(/[零一二两三四五六七八九十百千万]+/g, (run, off: number) => {
    if (!/[一二两三四五六七八九十百千万]/.test(run)) return run; // 纯「零零零」不动
    // 「二手/三手」这类成色词不是数：单字 + 后面跟「手」时保留原文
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

// 折旧估价（钱数只在代码里算，模型不碰）：二手每年折旧表，底价 = 估价的 85%
const DEPRECIATION = [1, 0.72, 0.55, 0.42, 0.33, 0.28];
function estimateUsed(origBuy: number, years?: number): { ref: number; base: number; note: string } {
  const y = years && years > 0 ? Math.min(Math.round(years), 5) : 1; // 没说年限的二手默认按 1 年估
  const ref = Math.round(origBuy * DEPRECIATION[y] * 10) / 10;
  const base = Math.round(ref * 0.85);
  return { ref, base, note: `按购入价 ¥${origBuy}${years ? ` · 用了 ${years} 年` : " · 没说年限先按 1 年"}估的（每年折旧），直接改数字` };
}

// 从主人一句话里提取碎片信息，合并进草稿
export function ingestText(d: InterviewDraft, text: string): InterviewState {
  const t = text.trim();
  const tn = cnToArabic(t); // 价格提取用转换副本，其余仍用原文
  // 出售物名：引号优先；无引号时接口语「卖一个二手帽子，」→「二手帽子」
  if (!d.listing_name) {
    const q = t.match(/[「《"'“]([^」》"'”]{2,20})[」》"'”]/);
    if (q) d.listing_name = q[1];
  }
  if (!d.listing_name) {
    const n = t.match(/(?:卖|出售|上架|挂)(?:一)?[个辆件只张台套]?\s*([^\s，。,；;？！?!]{2,12})/);
    // 纯数字（如「最少卖 20」里的 20）不是名字；语音没标点，剥掉价格短语尾巴（「二手帽子最少二十元」→「二手帽子」）
    if (n && !/^[¥\d.\s元]+$/.test(n[1])) d.listing_name = n[1].replace(/(?:最少|不低于|起码|底价|成本价?).*$/, "").trim() || undefined;
    if (d.listing_name) d.listing_name = d.listing_name.replace(/^(?:家里|柜子里|店里|房间)?(?:有|还有)?(?:一)?[台个只张件套辆]?(?=[\u4e00-\u9fa5A-Za-z]{2})/, "").trim() || d.listing_name;
  }
  // 仍无名：取第一段短语当出售物名（文档体常见「二手遮阳帽，九成新…」）
  if (!d.listing_name) {
    const first = t.split(/[，,。；;\n]/)[0].trim();
    if (first.length >= 2 && first.length <= 12 && !/^[¥\d.\s元]+$/.test(first) && !/卖|出售|上架|上传|文件/.test(first)) {
      // 口语前缀「家里有台」等一并剥掉（引号里的名字走上面的分支，不在此列）
      d.listing_name = first.replace(/^(?:家里|柜子里|店里|房间)?(?:有|还有)?(?:一)?[台个只张件套辆]?(?=[\u4e00-\u9fa5A-Za-z]{2})/, "").trim() || first;
    }
  }
  // 主人懒得起名 → 占位名
  if (!d.listing_name && /随便|你定|先这样|默认|都行/.test(t)) d.listing_name = "闲置好物";
  // 赔付承诺（主人给了就用主人的，没给 ensureDefaults 会替拟）
  const g = t.match(/(赔[^。；\n]{2,30}|假一赔\S{1,4})/);
  if (g) d.guarantee_text = d.guarantee_text && d.guarantee_text !== DEFAULT_GUARANTEE && d.guarantee_text !== DEFAULT_GUARANTEE_HOTEL ? d.guarantee_text : g[1];
  // 类目
  if (!d.category && /民宿|酒店|客栈|客房|住宿/.test(t)) d.category = "hotel";
  if (!d.category && /件|个|只|份|服务|次/.test(t)) d.category = "general";

  // 出售项：X 平台价Y 底价Z / X 卖Y 底价Z / X 卖Y 成本价Z
  const re =
    /([\u4e00-\u9fa5A-Za-z0-9·\-]{2,12})\s*[，,]?\s*(?:平台价?|卖|售价)\s*¥?(\d+(?:\.\d+)?)\s*[，,]?\s*(?:底价|成本价?)\s*¥?(\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tn)) !== null) {
    d.items.push({ name: m[1], ref_price: Number(m[2]), base_price: Number(m[3]), unit: d.category === "hotel" ? "晚" : "件" });
  }
  // 口语底价：「最少20元 / 最少卖20 / 不低于20 / 起码20」，或光秃一个数「50」
  const loose = tn.match(/(?:平台价?|卖)\s*¥?(\d+(?:\.\d+)?)\s*[，,]?\s*(?:底价|成本价?)\s*¥?(\d+(?:\.\d+)?)/);
  const orig = tn.match(/(?:购入价|买入价|原价)[^\d]{0,4}¥?(\d+(?:\.\d+)?)/);
  // 口语购入价：「5999买的 / 5999入手」；使用年限：「用了2年」
  const origBuy = orig ? Number(orig[1]) : Number(tn.match(/(\d{1,6})\s*元?\s*(?:买的|购入|入手|买来)/)?.[1] ?? 0) || undefined;
  const years = tn.match(/(?:用了?|买了?|转眼)\s*(\d{1,2})\s*年/);
  const oral = !loose ? tn.match(/(?:最少|不低于|起码)(?:卖)?\s*¥?(\d+(?:\.\d+)?)/) : null;
  const bare = !loose && !oral && d.items.length === 0 ? tn.match(/^¥?\s*(\d+(?:\.\d+)?)\s*元?$/) : null;
  if (d.items.length === 0 && loose) {
    d.items.push({ name: d.listing_name, ref_price: Number(loose[1]), base_price: Number(loose[2]), unit: d.category === "hotel" ? "晚" : "件" });
  } else if (d.items.length === 0 && orig && oral) {
    // 文档体：「购入价68 … 最少卖20」→ 购入价=锚价，最少卖=底价
    d.items.push({ name: d.listing_name, ref_price: Number(orig[1]), base_price: Number(oral[1]), unit: d.category === "hotel" ? "晚" : "件" });
  } else if (d.items.length === 0 && (oral || bare)) {
    const base = Number((oral ?? bare)![1]);
    // 没写购入价才垫 118%
    const ref = orig && Number(orig[1]) >= base ? Number(orig[1]) : Math.round(base * 1.18 * 10) / 10;
    d.items.push({ name: d.listing_name, ref_price: ref, base_price: base, unit: d.category === "hotel" ? "晚" : "件" });
  } else if (d.items.length === 0 && origBuy) {
    // 主人报了购入价但没定价（「5999买的，你看下能卖多少」）→ 小市按折旧自己估，主人改数即可
    const est = estimateUsed(origBuy, years ? Number(years[1]) : undefined);
    d.items.push({ name: d.listing_name, ref_price: est.ref, base_price: est.base, unit: d.category === "hotel" ? "晚" : "件", estNote: est.note });
  } else if (d.items.length === 0 && orig) {
    const ota = Number(orig[1]);
    d.items.push({ name: d.listing_name, ref_price: ota, base_price: Math.round(ota * 0.85 * 10) / 10, unit: d.category === "hotel" ? "晚" : "件" });
  } else if (d.items.length === 0 && !oral && !bare && !orig) {
    // 单项：只有总价 → 底价垫 85%
    const p = tn.match(/(?:平台价?|卖)\s*¥?(\d+(?:\.\d+)?)/);
    if (p) {
      const ota = Number(p[1]);
      d.items.push({ name: d.listing_name, ref_price: ota, base_price: Math.round(ota * 0.85), unit: d.category === "hotel" ? "晚" : "件" });
    }
  }

  ensureDefaults(d); // 能定的全定掉，主人只做否决
  const need = missingField(d);
  return { draft: d, done: !need };
}

// ---- LLM 驱动访谈：规则没接住的长尾口语 → 模型提取（function calling 协议通道）----
// 分工铁律：LLM 只准「提取主人明说的数」，绝不编造；折旧/垫价等数学一律由代码算（宪法数学不交给模型）
const DRAFT_TOOL = {
  type: "function",
  function: {
    name: "update_draft",
    description: "从主人上架商品的话语中提取结构化信息。只提取主人明说的，没说的字段不填，绝不编造价格。",
    parameters: {
      type: "object",
      properties: {
        listing_name: { type: "string", description: "出售物名称（主人话语中提到的商品名）" },
        category: { type: "string", enum: ["general", "hotel"], description: "general=通用商品 / hotel=酒店住宿" },
        guarantee_text: { type: "string", description: "主人承诺的赔付话术（如 假一赔十）" },
        notes: { type: "string", description: "成色/瑕疵/使用情况/卖点，如实转述一句话（如 九成新、屏幕有小亮点）。不美化不编造" },
        user_min_price: { type: "number", description: "主人明说的出售价/最低卖价（元）。「收个两百块就出」「两百五左右出掉」都是出售价。没说就不填，绝不估" },
        user_ref_price: { type: "number", description: "主人明说的【当初购入/买入】的原价（元）。注意：出售价填 user_min_price，不是这里" },
        years_used: { type: "number", description: "使用年限（年）" },
        wants_estimate: { type: "boolean", description: "主人问「你看能卖多少/值多少」时为 true" },
      },
    },
  },
};

function saneName(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return s.length >= 2 && s.length <= 20 && !/^[\d\s¥元.]+$/.test(s) && !/卖|出售|上架|上传|文件/.test(s) ? s : null;
}

export async function ingestSmart(d: InterviewDraft, text: string): Promise<InterviewState> {
  const state = ingestText(d, text); // 规则先行：快、稳、免 Key
  if (state.done || !llmReady()) return state;
  try {
    const out = await callLlm(
      [
        { role: "system", content: "你是上架访谈助手。从主人的话里提取结构化字段：只提取主人明说的，没说的字段不填，绝不编造价格。主人没给底价时宁可不填。" },
        { role: "user", content: `当前草稿：${JSON.stringify(d)}\n主人刚说：${text}` },
      ],
      [DRAFT_TOOL]
    );
    if (!out.toolCall) console.error("[interview] LLM 无 toolCall，content:", out.content?.slice(0, 200));
    const a = out.toolCall?.name === "update_draft" ? (out.toolCall.args as Record<string, unknown>) : null;
    if (!a) return state;
    const dd = state.draft;
    const name = saneName(a.listing_name);
    if (!dd.listing_name && name) dd.listing_name = name;
    if (!dd.category && (a.category === "hotel" || a.category === "general")) dd.category = a.category;
    // 承诺：主人真说了话术且当前还是默认版才采纳（主人给过的绝不覆盖）
    const g = String(a.guarantee_text ?? "").trim();
    const isDefault = dd.guarantee_text === DEFAULT_GUARANTEE || dd.guarantee_text === DEFAULT_GUARANTEE_HOTEL;
    if (isDefault && g.length >= 2 && g.length <= 30) dd.guarantee_text = g;
    // 成色/瑕疵：如实记，挂进商品卡
    const n = String(a.notes ?? "").trim();
    if (n.length >= 2 && n.length <= 120) dd.notes = dd.notes ? `${dd.notes}；${n}` : n;
    // 价格：只接主人明说的数，数学照旧代码算
    if (dd.items.length === 0) {
      const min = Math.min(Number(a.user_min_price) || 0, 9_999_999);
      const ref = Math.min(Number(a.user_ref_price) || 0, 9_999_999);
      const years = Math.min(Number(a.years_used) || 0, 5);
      if (min > 0) {
        const anchor = ref > 0 && ref >= min ? ref : Math.round(min * 1.18 * 10) / 10;
        dd.items.push({ name: dd.listing_name, ref_price: anchor, base_price: min, unit: dd.category === "hotel" ? "晚" : "件" });
      } else if (ref > 0 && a.wants_estimate === true) {
        // 只有主人明确问「你看能卖多少」才允许估价；只是报价没问的，宁可追问底价也不编语义
        const est = estimateUsed(ref, years || undefined);
        dd.items.push({ name: dd.listing_name, ref_price: est.ref, base_price: est.base, unit: dd.category === "hotel" ? "晚" : "件", estNote: est.note });
      }
    }
    ensureDefaults(dd);
    const need = missingField(dd);
    return { draft: dd, done: !need };
  } catch (e) {
    console.error("[interview] LLM 拟稿失败:", e instanceof Error ? e.message : String(e));
    return state; // LLM 失败不拦路：规则结果照常返回
  }
}

// ---- 拟人回复生成（C 全套·B）：模型只管「怎么说」，数字全部来自代码事实块并逐个校验 ----
// 分工铁律不变：提取/估价/红线在管道与代码里；LLM 只把「本轮发生了什么」说成人话。
// 校验失败或模型不可用 → 回退模板（诚实降级，行为不劣于现状）。
export interface HistoryTurn {
  role: "user" | "assistant";
  content: string;
}

function diffLines(prev: InterviewDraft, next: InterviewDraft): string[] {
  const out: string[] = [];
  if (!prev.listing_name && next.listing_name) out.push(`商品名定为「${next.listing_name}」`);
  if (!prev.category && next.category) out.push(`类目：${next.category === "hotel" ? "酒店住宿" : "通用商品"}`);
  const pi = prev.items[0];
  const ni = next.items[0];
  if (!pi && ni)
    out.push(
      `新增出售项：${ni.name ?? next.listing_name ?? "单项"}，锚价 ¥${ni.ref_price}，底价 ¥${ni.base_price}${ni.estNote ? `（来历：${ni.estNote}）` : ""}`
    );
  if (pi && ni && (pi.base_price !== ni.base_price || pi.ref_price !== ni.ref_price))
    out.push(`价格更新：锚价 ¥${ni.ref_price} / 底价 ¥${ni.base_price}`);
  if (prev.notes !== next.notes && next.notes) out.push(`成色/卖点：${next.notes}`);
  if (!out.length) out.push("本轮主人没有给出新信息，草稿未变化");
  return out;
}

export async function interviewReplySmart(
  state: InterviewState,
  text: string,
  prev: InterviewDraft,
  history: HistoryTurn[]
): Promise<string> {
  const fallback = interviewReply(state);
  if (!llmReady()) return fallback;
  try {
    const facts = [
      `当前草稿：${JSON.stringify(state.draft)}`,
      `本轮变化：${diffLines(prev, state.draft).join("；")}`,
      state.done
        ? "状态：草稿已齐——引导主人「确认上架」或直接改数字，不要从头复读整张稿子"
        : `状态：还缺信息——自然追问（${missingField(state.draft) ?? ""}）`,
      "铁律：回复里所有价格数字只能来自草稿（锚价/底价/购入价/年限），绝不出现任何新价格；草稿刚拼齐时要说「拟好」并引导「确认上架」。",
    ].join("\n");
    const out = await callLlm([
      {
        role: "system",
        content:
          "你是主人的上架管家小市：拟人、简洁、有温度，像熟悉的主人身边的伙计。回答主人刚说的话；主人质疑价格时解释估价来历（购入价×折旧、年限假设），并邀请主人直接改数字。绝不输出 JSON。",
      },
      ...history.slice(-8),
      { role: "user", content: `主人刚说：${text}\n\n${facts}` },
    ]);
    const reply = out.content?.trim();
    if (!reply || reply.length > 500) return fallback;
    // 数字一致性校验：回复里每个数字都必须在事实块/草稿中存在（模型改不了数）
    const factBlob = JSON.stringify(state.draft) + facts;
    const nums = reply.match(/\d+(?:\.\d+)?/g) ?? [];
    if (nums.some((n) => !factBlob.includes(n))) return fallback;
    return reply;
  } catch (e) {
    console.error("[interview] 拟人回复生成失败，回退模板:", e instanceof Error ? e.message : String(e));
    return fallback;
  }
}

export function interviewReply(state: InterviewState): string {  const d = state.draft;
  if (state.done) {
    const lines = d.items
      .map((it) => {
        const line = `· ${it.name ?? "未命名出售项"}：锚价 ¥${it.ref_price} / 底价 ¥${it.base_price}（红线）`;
        return it.estNote ? `${line}（${it.estNote}）` : line;
      })
      .join("\n");
    const isMyDraft = d.guarantee_text === DEFAULT_GUARANTEE || d.guarantee_text === DEFAULT_GUARANTEE_HOTEL;
    const media = [
      (d.photos?.length ?? 0) > 0 ? `图 ×${d.photos!.length}` : "",
      (d.videos?.length ?? 0) > 0 ? `视频 ×${d.videos!.length}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return `我替你拟好了，看一眼要不要改：\n【${d.listing_name}】（${d.category === "hotel" ? "酒店类目" : "通用商品"}）${media ? `  素材：${media}` : ""}\n${lines}\n${d.notes ? `成色：${d.notes}\n` : ""}承诺：${d.guarantee_text}${isMyDraft ? "（我拟的默认版，不满意直接说换一个）" : ""}\n\n回「确认上架」就挂出去全网可谈；要改哪里直接说。`;
  }
  return missingField(d) ?? "";
}

// 主人确认 → 落库 + 标记在售（上传的图/视频随商品卡随行）
export function commitListing(userId: number, d: InterviewDraft): number {
  const db = getDb();
  const material = JSON.stringify({
    text: d.notes ?? "", // 成色/瑕疵随商品卡随行
    images: d.photos ?? [],
    videos: d.videos ?? [],
  });
  const info = db
    .prepare("INSERT INTO listings (owner_id, name, category, material, guarantee_text, active) VALUES (?, ?, ?, ?, ?, 1)")
    .run(userId, d.listing_name ?? "未命名出售物", d.category ?? "general", material, d.guarantee_text ?? "");
  const lid = Number(info.lastInsertRowid);
  const ins = db.prepare("INSERT INTO items (listing_id, name, ref_price, base_price, unit) VALUES (?, ?, ?, ?, ?)");
  for (const it of d.items) {
    ins.run(lid, it.name ?? "默认出售项", it.ref_price ?? 0, it.base_price ?? 0, it.unit ?? "件");
  }
  return lid;
}
