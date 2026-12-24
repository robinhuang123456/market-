import { NextResponse } from "next/server";
import { getDb, ensureSeed } from "@/lib/db";
import { currentUser } from "@/lib/auth";

// 只读历史：主人与自家 Agent 的全部落库对话（buy 侧管家对话；sell 访谈不落库，诚实没有）。
// 游标分页（before_id = messages.id），纯 SELECT，不碰 chat 路由的读写逻辑。
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const url = new URL(request.url);
  const limit = Math.min(Number(url.searchParams.get("limit")) || 50, 200);
  const beforeId = Number(url.searchParams.get("before_id")) || 0;
  const db = getDb();
  const params: (number | string)[] = beforeId ? [user.id, beforeId, limit] : [user.id, limit];
  const rows = db
    .prepare(
      `SELECT m.id, m.conversation_id, m.role, m.content, m.ts, c.side, c.created_at AS conv_created_at
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
       WHERE c.user_id = ? ${beforeId ? "AND m.id < ?" : ""}
       ORDER BY m.id DESC LIMIT ?`
    )
    .all(...params) as {
    id: number;
    conversation_id: number;
    role: string;
    content: string;
    ts: string;
    side: string;
    conv_created_at: string;
  }[];
  const hasMore = rows.length === limit;
  return NextResponse.json({ items: rows, hasMore });
}
