import { NextResponse } from "next/server";
import { ensureSeed } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { webMarketResearch } from "@/lib/search";

// 互联网行情直连口（登录后可用）：没 Key 诚实降级，回归测试不走 LLM 也能断言
export async function POST(request: Request) {
  ensureSeed();
  if (!currentUser(request)) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as { query?: string };
  const r = await webMarketResearch(String(body.query ?? ""));
  return NextResponse.json(r);
}
