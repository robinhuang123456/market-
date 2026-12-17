import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { markPaid } from "@/lib/pay";
import { myNodeId } from "@/lib/a2a";

// ══════ x402 支付轨道（模拟结算）══════
// 谈成后 /api/a2a/offer 回 HTTP 402 + Payment-Required，订单托管停在 created；
// 买家 Agent（或节点钱包插件）带 requestId 调此端点结算入账。
// 诚实呈现：provider=simulate；接真链路时此端点换成稳定币/支付宝代收。
export async function POST(request: Request) {
  let p: { requestId?: number; order_ref?: number };
  try {
    p = (await request.json()) as typeof p;
  } catch {
    return NextResponse.json({ ok: false, error: "请求体不是合法 JSON" }, { status: 400 });
  }
  const orderId = Number(p.requestId ?? p.order_ref ?? 0);
  if (!orderId) return NextResponse.json({ ok: false, error: "缺少 requestId" }, { status: 400 });

  const db = getDb();
  const pay = db
    .prepare("SELECT id, amount, status FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1")
    .get(orderId) as { id: number; amount: number; status: string } | undefined;
  if (!pay) return NextResponse.json({ ok: false, error: `订单 #${orderId} 没有待结算款项` }, { status: 404 });
  if (["settled", "paid_escrow", "settling"].includes(pay.status)) {
    return NextResponse.json({ ok: true, settled: true, node: myNodeId(), note: "已结算过，幂等返回" });
  }
  if (pay.status !== "created") {
    return NextResponse.json({ ok: false, error: `款项状态 ${pay.status} 不可结算` }, { status: 409 });
  }
  markPaid(orderId);
  return NextResponse.json({
    ok: true,
    settled: true,
    node: myNodeId(),
    order_ref: orderId,
    amount: pay.amount,
    rail: "x402-sim", // 诚实标注：模拟轨道
  });
}
