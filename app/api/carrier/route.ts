import { NextResponse } from "next/server";
import { ensureSeed } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { queryCarrierTrace } from "@/lib/carrier";

// 承运商官方轨迹直连口（登录后可用）：没 Key 诚实降级，回归测试不走 LLM 也能断言
export async function POST(request: Request) {
  ensureSeed();
  if (!currentUser(request)) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as { carrier?: string; tracking_no?: string; customer_name?: string };
  const r = await queryCarrierTrace(String(body.carrier ?? ""), String(body.tracking_no ?? ""), String(body.customer_name ?? ""));
  return NextResponse.json(r);
}
