import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { callLlm, llmReady } from "@/lib/agent";
import { detectHat } from "@/lib/intent";
import type { InterviewDraft, HistoryTurn } from "@/lib/interview";

// ══════ 第一跳模型路由：模型看原话+历史+访谈草稿，决定走哪条管道 ══════
// 之前正则先理解、模型后干活——「我有几个出售物」被「出售」劫持进上架访谈（复读机感的主因）。
// 现在第一跳就交给模型；模型不可用才回退正则（诚实降级，engine 字段如实标注）。

const ROUTE_TOOL = {
  type: "function",
  function: {
    name: "route_intent",
    description: "判断主人这句话该走哪条业务管道",
    parameters: {
      type: "object",
      properties: {
        intent: {
          type: "string",
          enum: ["sell", "buy", "query", "chat"],
          description:
            "sell=上架访谈（说商品信息/回答访谈追问/要卖东西）；buy=买方委托（要买东西下单）；query=查询问答（问数量/在售/订单/行情/进度等，不新增商品也不下单）；chat=闲聊寒暄",
        },
      },
      required: ["intent"],
    },
  },
};

export async function POST(request: Request) {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as { text?: string; history?: HistoryTurn[]; draft?: InterviewDraft };
  const text = String(body.text ?? "").trim();
  if (!text) return NextResponse.json({ error: "缺少消息" });

  const regex = detectHat(text);
  const fallback = regex === "both" ? "chat" : regex === "none" ? "chat" : regex;
  // 查询快判：含明确查询名词（出售物/货架/订单等）的句子必是查询——确定性规则优先，不赌模型
  if (/出售物|货架|我的订单|订单号|在售了吗|上架了吗|卖了多少|列出.{0,6}商品|几个.{0,4}(在售|出售|商品)/.test(text)) {
    return NextResponse.json({ intent: "query", engine: "regex" });
  }
  if (!llmReady()) {
    return NextResponse.json({ intent: fallback, engine: "regex" });
  }

  try {
    const hasDraft = !!(body.draft && (body.draft.listing_name || (body.draft.items?.length ?? 0) > 0));
    const draftNote = hasDraft
      ? `进行中的上架访谈草稿：${JSON.stringify(body.draft).slice(0, 600)}——有访谈进行中，主人在补充商品信息或回答追问时选 sell`
      : "（当前没有进行中的上架访谈）";
    const hist = (body.history ?? [])
      .slice(-6)
      .map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", content: String(h.content ?? "").slice(0, 200) }));
    const out = await callLlm(
      [
        {
          role: "system",
          content:
            "你是业务路由器。根据主人这句话+上下文，只调 route_intent 给出 intent。判别要点：带「出售物/在售/上架了吗/卖了多少/几个」等字样的疑问句是查询(query)不是上架；主人描述商品信息（名称/价格/成色/购入价）→sell；表达购买意愿→buy；寒暄无关→chat。",
        },
        ...hist,
        { role: "user", content: `主人说：${text}\n${draftNote}` },
      ],
      [ROUTE_TOOL]
    );
    const intent = out.toolCall?.name === "route_intent" ? String(out.toolCall.args.intent ?? "") : "";
    if (["sell", "buy", "query", "chat"].includes(intent)) {
      return NextResponse.json({ intent, engine: "llm" });
    }
    return NextResponse.json({ intent: fallback, engine: "regex" });
  } catch (e) {
    console.error("[route] 模型路由失败，回退正则:", e instanceof Error ? e.message : String(e));
    return NextResponse.json({ intent: fallback, engine: "regex" });
  }
}
