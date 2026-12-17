import { getDb } from "./db";
import { matchForBrief, needsBuyerApproval, profileOf, type MatchResult } from "./match";
import { negotiateLocal, negotiateRemote } from "./negotiate";
import { createEscrow, markPaid } from "./pay";
import { makeMandate } from "./ap2";
import { loadBrief, saveBrief, clearBrief } from "./brief";
import { matchSpec } from "./genui";

// ══════ 购买执行层（宪法硬约束住这里，不留给对话层发挥）══════
// 「确认开找」统一入口：需求卡 ↔ 全市场逐条比对 → 无货诚实 / 不确定出审批卡 / 权限内自动成交
// 审批按钮（协议通道）与 LLM 工具调用（request_purchase）共用本函数——宪法只有一份，两条路都绕不过。
// 语义与 chat route 的确认分支逐行一致（usage/budget_open/confirmed 锁卡）。

export interface CommitFindResult {
  reply: string;
  approvalId?: string;
  options?: string[];
  viz?: object;
  mood: string;
  done?: boolean;
  noBrief?: boolean;
}

export async function commitFind(userId: number, convId: number): Promise<CommitFindResult> {
  const db = getDb();
  const say = (text: string) =>
    db.prepare("INSERT INTO messages (conversation_id, role, content) VALUES (?, 'ai', ?)").run(convId, text);
  const brief = loadBrief(userId);
  if (!brief?.what) {
    const reply = "手上没有你的需求卡——先说想买什么（比如「帮我买二手帽子」），我帮你梳理成卡。";
    say(reply);
    return { reply, mood: "curious", noBrief: true };
  }
  const profile = profileOf(userId);
  saveBrief(userId, { ...brief, confirmed: true }); // 开找即锁卡：审批期间的普通闲聊不再被访谈续谈门吞掉
  const results = matchForBrief(brief, profile);
  if (results.length === 0) {
    clearBrief(userId);
    const missNote = brief.requirements.length ? `，${brief.requirements.length} 条硬性要求一条都没对上商品卡原文` : "";
    const reply = `按这张需求卡问遍了全市场（本节点 + 对等节点登记），没有符合「${brief.what}」的${missNote}——我不假装有货。可以把要求放宽一点再开找，或者等新主人接入。`;
    say(reply);
    return { reply, mood: "disappointed", done: true };
  }
  const top: MatchResult = results[0];
  const bt = top as MatchResult & { hits?: string[]; misses?: string[]; within_budget?: boolean };
  const intentStr = `${brief.what}${brief.usage ? " " + brief.usage : ""} 预算${brief.max_price ?? "未定"}`;
  const appr = needsBuyerApproval(userId, intentStr, profile, top, results);
  const qty = brief.qty ?? 1;
  const cn = brief.when?.match(/(\d{1,2})\s*号/)?.[1];
  const d = new Date();
  if (cn) {
    d.setMonth(Number(cn) - 1 > d.getMonth() ? Number(cn) - 1 : d.getMonth());
    d.setDate(Number(cn));
  } else d.setDate(d.getDate() + 1);
  const date = brief.when?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? d.toISOString().slice(0, 10);
  const autoPay = brief.auto_pay ?? false;
  const maxPrice = brief.max_price ?? top.direct;
  const viz = matchSpec(brief.what, results.slice(0, 3));
  // 诚实门：预算开放/要求有没对上的/超支付红线的 → 一律出审批卡（宪法：不确定就问主人）
  const uncertain = !brief.max_price || (bt.misses?.length ?? 0) > 0 || !bt.within_budget || appr.need;
  const title = !brief.max_price
    ? `你没定预算红线（说了不知道）——「${top.item_name}」直订 ¥${top.direct}。确认买吗？买了才算数，我不替你做主。`
    : !bt.within_budget
      ? `「${top.item_name}」直订 ¥${top.direct}，超出你的支付红线 ¥${maxPrice}——我不会自动越过，要继续吗？`
      : (bt.misses?.length ?? 0) > 0
        ? `「${top.item_name}」有 ${bt.misses!.length} 条要求（${bt.misses!.join("、")}）在商品卡里没对上原文——拿不准就问你：直接买吗？`
        : appr.title;
  if (uncertain) {
    const apprId = `buyer_${convId}_${Date.now()}`;
    db.prepare("INSERT INTO approvals (id, side, user_id, conversation_id, title, detail, payload, ts) VALUES (?, 'buyer', ?, ?, ?, ?, ?, ?)").run(
      apprId,
      userId,
      convId,
      title,
      `${brief.what}${brief.usage ? ` · 用途 ${brief.usage}` : ""} · ${brief.max_price ? `预算 ¥${maxPrice}` : "预算开放"}${brief.requirements.length ? ` · 要求 ${brief.requirements.join("/")}` : ""}`,
      JSON.stringify({
        targets: [top, results.find((r) => r.item_id !== top.item_id)].filter(Boolean),
        intent: intentStr,
        qty,
        date,
        autoPay,
        maxPrice,
        // AP2 mandate：主人授权凭证（批准时校验）
        ...makeMandate(`user_${userId}`, { item: top.item_name, max_price: maxPrice, qty }),
      }),
      Date.now()
    );
    const sayReply = `${title}\n（匹配明细在卡片里——绿✓是商品卡原文对上的，黄✗是没对上的，红线外我不会自动买。）`;
    say(sayReply);
    return { reply: sayReply, approvalId: apprId, options: ["买", "先不买"], viz, mood: "ask" };
  }
  // 红线内、要求全命中、无悬念 → 自动成交（宪法：Agent 权限内不打扰主人）
  const me = db.prepare("SELECT credit FROM users WHERE id = ?").get(userId) as { credit: number } | undefined;
  const r = top.instance_url
    ? await negotiateRemote(top, userId, intentStr, maxPrice, qty, date, autoPay, me?.credit ?? 80)
    : negotiateLocal(top.listing_id, { id: top.item_id, name: top.item_name, ref_price: top.ref_price, base_price: top.base_price, unit: top.unit }, top.category, top.guarantee_text, userId, intentStr, maxPrice, qty, date, autoPay);
  if (r.ok && r.orderId && autoPay) {
    const total = Math.round(top.direct * qty * 100) / 100;
    createEscrow(r.orderId, total);
    markPaid(r.orderId);
  }
  clearBrief(userId);
  const rec = `按你的需求卡逐条比对${bt.hits?.length ? `（${bt.hits.join("、")} 全部命中）` : ""}，挑了「${top.item_name}」：直订 ¥${top.direct}，红线内。`;
  const reply = `${rec}\n${r.summary}${r.orderId ? `\n订单卡：/card/${r.orderId}` : ""}`;
  say(reply);
  return { reply, viz, done: r.ok, mood: r.ok ? "happy" : "worried" };
}
