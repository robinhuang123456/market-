import { NextResponse } from "next/server";
import { getDb, ensureSeed } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { profileOf, type MatchResult } from "@/lib/match";
import { negotiateLocal, negotiateRemote } from "@/lib/negotiate";
import { callLlm, llmReady } from "@/lib/agent";
import { createEscrow, markPaid } from "@/lib/pay";
import { MARKET_CATALOG } from "@/lib/genui";
import { verifyMandate } from "@/lib/ap2";
import { remember, recall } from "@/lib/memory";
import { TOOL_SCHEMAS, runTool } from "@/lib/tools";
import { DEMAND_INTELLIGENCE_V3 } from "@/lib/skill-demand-intelligence-v3";

// 买家唯一窗口：主人 ↔ 自己的管家 Agent（AgentA）。
// 对话本身不设规则：模型自己决定闲聊、追问、拟稿还是调工具；
// 硬闸门（钱、底价、权限、状态机）全部住在工具/执行层代码里，不靠对话层自觉。
// 情绪标签：让前端情绪体与内容同步（买/卖两侧对称使用）
function moodOf(message: string): string {
  if (/销售额|利润|账本|报表|卖了多少|营业额/.test(message)) return "proud";
  if (/审批|越权|想便宜|低价买|拍板/.test(message)) return "ask";
  if (/大单|大生意|赚大/.test(message)) return "excited";
  if (/好评|五星|成交|卖出去|开单/.test(message)) return "happy";
  if (/申诉/.test(message)) return "sad";
  if (/谢谢|辛苦|多亏/.test(message)) return "grateful";
  if (/恶意|乱砍|乱杀/.test(message)) return "angry";
  if (/没单|冷清|没开单|无聊|闲/.test(message)) return "bored";
  return "calm";
}

export async function POST(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as {
    message?: string;
    conversationId?: number;
    resolveApprovalId?: string;
    choice?: number;
  };
  const db = getDb();
  let convId = Number(body.conversationId) || 0;
  if (!convId) {
    const info = db
      .prepare("INSERT INTO conversations (user_id, side, status) VALUES (?, 'buy', 'open')")
      .run(user.id);
    convId = Number(info.lastInsertRowid);
  }
  const say = (text: string) =>
    db.prepare("INSERT INTO messages (conversation_id, role, content) VALUES (?, 'ai', ?)").run(convId, text);
  const hear = (text: string) =>
    db.prepare("INSERT INTO messages (conversation_id, role, content) VALUES (?, 'me', ?)").run(convId, text);

  // ---- 审批卡选择：主人点了选项 → 继续谈判（动作执行层，不属于聊天规则）----
  if (body.resolveApprovalId) {
    const appr = db.prepare("SELECT * FROM approvals WHERE id = ? AND user_id = ?").get(body.resolveApprovalId, user.id) as
      | { id: string; payload: string; decision: string; title: string }
      | undefined;
    if (!appr || appr.decision) return NextResponse.json({ error: "审批不存在或已处理" });
    const p = JSON.parse(appr.payload) as {
      targets: MatchResult[];
      intent: string;
      qty: number;
      date: string;
      autoPay: boolean;
      maxPrice: number;
      mandate?: Parameters<typeof verifyMandate>[0];
      sig?: string;
    };
    // AP2 校验：mandate 必须有效（未篡改、未过期、属于本节点）才放行
    if (!verifyMandate(p.mandate, p.sig)) {
      db.prepare("UPDATE approvals SET decision = 'rejected:mandate_invalid' WHERE id = ?").run(appr.id);
      say("审批凭证校验失败——按宪法，没有有效授权的单我不办。");
      return NextResponse.json({ conversationId: convId, reply: "审批凭证校验失败——没有有效授权的单我不办。", mood: "determined" });
    }
    const choice = Number(body.choice ?? 0);
    const decision = choice >= 0 && choice < p.targets.length ? `choice:${choice}` : "rejected";
    db.prepare("UPDATE approvals SET decision = ? WHERE id = ?").run(decision, appr.id);
    hear(`（审批）${p.targets[choice]?.item_name ?? "取消"}`);
    if (choice >= p.targets.length || !p.targets[choice]) {
      say("好的，先不买。想买的时候随时说。");
      return NextResponse.json({ conversationId: convId, reply: "好的，先不买。", done: true, mood: "calm" });
    }
    const target = p.targets[choice];
    const r = target.instance_url
      ? await negotiateRemote(target, user.id, p.intent, p.maxPrice, p.qty, p.date, p.autoPay, user.credit)
      : negotiateLocal(target.listing_id, { id: target.item_id, name: target.item_name, ref_price: target.ref_price, base_price: target.base_price, unit: target.unit }, target.category, target.guarantee_text, user.id, p.intent, p.maxPrice, p.qty, p.date, p.autoPay);
    if (r.ok && r.orderId && p.autoPay) {
      const total = Math.round(target.direct * p.qty * 100) / 100;
      createEscrow(r.orderId, total);
      markPaid(r.orderId);
    }
    const reply = `${r.summary}${r.orderId ? `\n订单卡：/card/${r.orderId}` : ""}`;
    say(reply);
    return NextResponse.json({ conversationId: convId, reply, done: r.ok, mood: r.ok ? "happy" : "worried" });
  }

  const message = String(body.message ?? "").trim();
  if (!message) return NextResponse.json({ error: "缺少消息" });
  hear(message);
  remember(user.id, message); // 记忆层：偏好事实自己生长（宪法6）

  // 没有模型 Key：诚实说明，不假装聊天（也不拿规则模板冒充模型）
  if (!llmReady()) {
    const reply = "我这边还没接上模型（设置页填 LLM Key 后就能自由聊）。这句是兜底提示，不是模型回答——我不装。";
    say(reply);
    return NextResponse.json({ conversationId: convId, reply, mood: "calm" });
  }

  try {
    const profile = profileOf(user.id);
    const SHOW = {
      type: "function",
      function: {
        name: "show_genui",
        description: "把数据/审批单/货架/物流卡渲染成可视卡片给主人。spec 形如 {root:'<id>', elements:{<id>:{type,props}}}。",
        parameters: {
          type: "object",
          properties: {
            root: { type: "string", description: "根元素 id" },
            elements: { type: "object", description: "元素表：id → {type, props}，type 只能是目录内组件" },
          },
          required: ["root", "elements"],
        },
      },
    };
    const tools = [SHOW, ...TOOL_SCHEMAS];
    const histRows = db
      .prepare("SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 12")
      .all(convId) as { role: string; content: string }[];
    const history = histRows
      .filter((m) => m.content && !m.content.startsWith("（审批）"))
      .slice(1) // 倒序取 12 条后丢掉第 1 条 = 刚插入的本条消息
      .reverse()
      .map((m) => ({ role: m.role === "me" ? "user" : "assistant", content: m.content }));
    const baseMsgs = [
      {
        role: "system",
        content: `你是「小市」，主人雇的买卖管家，只站主人这边。说话像具体的人：短句、口语、有温度，不客服腔。
主人在跟你自由聊天：可以闲聊、吐槽、问东问西，也可以随时改主意。先接住他这句话本身，别把人往固定流程里赶；他没说要办事，就不要推销需求卡或催下单。
主人画像：${JSON.stringify(profile)}。主人最近记住的事：${recall(user.id).join("；") || "（暂无）"}。

工具怎么用由你自己判断：
· 主人提到想买什么、补要求 → 调 draft_buyer_brief 梳理需求卡；支付红线（max_price）只能来自主人明说，绝不代填、绝不估；主人说不知道预算就传 budget_open=true。工具返回 prompt_for_user 就自然地问出来，别照本宣科。
· 主人明确确认开找/要买 → 调 request_purchase，把返回如实转述（匹配明细在卡片里；出审批卡就等主人拍板，别催）。
· 账本/货架 → get_ledger / get_listings；行情/比价 → search_network / compare_prices / web_market_research（互联网行情没配搜索 Key 会诚实提示）；物流 → get_shipment / record_shipment；下架 → remove_listing；只看货不比价 → find_matches。
· 要给主人看卡片调 show_genui（组件白名单：${MARKET_CATALOG}）。

硬边界（工具层代码级拦截，不靠你自觉）：主人的支付红线与卖家的底价红线你都碰不了；查不到、没货就直说，绝不编造；拿不准的事出审批卡问主人，不替主人拍板。绝不把 JSON 写进对话文本。

${DEMAND_INTELLIGENCE_V3}`,
      },
      ...history,
      { role: "user", content: message },
    ];
    let spec: object | null = null;
    let briefState: string | undefined;
    let briefPayload: unknown;
    let approvalId: string | undefined;
    let options: string[] | undefined;
    const toolNotes: string[] = [];
    let out = await callLlm(baseMsgs, tools);
    for (let i = 0; i < 4 && out.toolCall?.name; i++) {
      const name = out.toolCall.name;
      if (name === "show_genui") {
        const args = out.toolCall.args as { root?: string; elements?: Record<string, unknown> };
        if (args.root && args.elements) spec = { root: args.root, elements: args.elements };
        break;
      }
      let result: unknown;
      try {
        const args =
          name === "request_purchase"
            ? { ...(out.toolCall.args ?? {}), conversation_id: convId }
            : out.toolCall.args ?? {};
        result = await runTool(name, args, user.id);
      } catch (e) {
        result = { error: e instanceof Error ? e.message : "工具执行失败" };
      }
      const rr = result as {
        spec?: object;
        brief_state?: string;
        brief?: unknown;
        approvalId?: string;
        options?: string[];
      };
      if (name === "draft_buyer_brief") {
        briefState = rr.brief_state;
        briefPayload = rr.brief;
      }
      if (name === "request_purchase") {
        approvalId = rr.approvalId;
        options = rr.options;
      }
      if (rr.spec && !spec) spec = rr.spec;
      if (name === "get_shipment") {
        const sh = result as { order_id?: number; carrier?: string; tracking_no?: string; status?: string; note?: string };
        if (sh?.order_id) {
          spec = {
            root: "ship",
            elements: {
              ship: { type: "LogisticsCard", props: { order_id: sh.order_id, carrier: sh.carrier, tracking_no: sh.tracking_no, status: sh.status, note: sh.note } },
            },
          };
        }
      }
      toolNotes.push(`工具 ${name} 返回的真实数据：\n${JSON.stringify(result).slice(0, 3500)}`);
      out = await callLlm(
        [
          {
            role: "system",
            content:
              "你是小市，主人雇的买卖管家。下面是工具返回的真实数据——只准基于它回答，查不到就直说没有，保留 note 里的诚实说明；数据里带 prompt_for_user 就把那个问题问出来。口语短句，不客服腔，绝不输出 JSON。",
          },
          ...history,
          { role: "user", content: message },
          ...toolNotes.map((t) => ({ role: "user", content: t })),
        ],
        tools
      );
    }
    let reply = out.content || "";
    if (!reply && spec) reply = "数据我摊在卡片里了——看着比我念快。";
    if (!reply) reply = "我没接住这句，你再说一遍？";
    say(reply);
    return NextResponse.json({
      conversationId: convId,
      reply,
      viz: spec ?? undefined,
      mood: spec && !out.content ? "proud" : moodOf(message),
      briefState,
      brief: briefPayload,
      approvalId,
      options,
    });
  } catch (e) {
    console.error("[chat] LLM 链路异常:", e);
    const reply = "刚才模型那边断了，这句没答上——再发一次试试。";
    say(reply);
    return NextResponse.json({ conversationId: convId, reply, mood: "worried" });
  }
}
