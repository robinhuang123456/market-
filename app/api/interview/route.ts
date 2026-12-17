import { NextResponse } from "next/server";
import { ensureSeed } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { ingestSmart, interviewReplySmart, commitListing, type InterviewDraft, type HistoryTurn } from "@/lib/interview";

// 上架访谈：主人把碎片信息一句句说给 Agent，Agent 拼图，齐了交完整商品卡，确认才在售
export async function POST(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as { text?: string; draft?: InterviewDraft; commit?: boolean; history?: HistoryTurn[] };
  const prev = body.draft ?? { items: [] };

  if (body.commit) {
    if (!prev.listing_name || prev.items.length === 0) {
      return NextResponse.json({ error: "商品卡不完整" });
    }
    const id = commitListing(user.id, prev);
    return NextResponse.json({ reply: `已上架并标记在售（出售物 #${id}）——现在全网对等 Agent 都能检索到它了。`, committed: true });
  }

  const text = String(body.text ?? "").trim();
  if (!text) return NextResponse.json({ error: "缺少描述" });
  const state = await ingestSmart(structuredClone(prev), text);
  // 短期记忆贯通：前端带来最近几轮对话，拟人回复才接得住「还能值这么多钱吗」这类追问
  const history: HistoryTurn[] = (Array.isArray(body.history) ? body.history : [])
    .slice(-8)
    .map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", content: String(h.content ?? "").slice(0, 300) }));
  const reply = await interviewReplySmart(state, text, prev, history);
  return NextResponse.json({ reply, draft: state.draft, done: state.done });
}
