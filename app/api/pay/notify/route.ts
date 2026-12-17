import { NextResponse } from "next/server";
import { getDb, ensureSeed } from "@/lib/db";
import { markPaid } from "@/lib/pay";
import { alipayReady, verifyNotify, notifyExpect } from "@/lib/alipay";

// 支付宝异步通知：POST 表单（不是 JSON）。验签 → 归属校验 → 幂等入账 → 回 success/fail
// notify_url 可选：本地无公网地址时省略该字段，由 /api/pay/query 服务端查单兜底——处理代码仍然必须实现
export async function POST(request: Request) {
  ensureSeed();
  if (!alipayReady()) return new Response("fail", { status: 200 }); // 未配置通道，不假装收到

  const p: Record<string, string> = {};
  try {
    const form = await request.formData();
    form.forEach((v, k) => (p[k] = String(v)));
  } catch {
    return new Response("fail", { status: 200 });
  }

  const { appId, sellerId } = notifyExpect();

  // 1. 验签（验签失败脱敏记录 + fail）
  if (!(await verifyNotify(p))) {
    console.error("[alipay notify] 验签失败 out_trade_no:", p.out_trade_no ?? "无");
    return new Response("fail", { status: 200 });
  }

  // 2. 事件排除：退款/关单/分账特征 → 不是付款通知，回 success 停止重推但绝不入账
  if (p.out_biz_no || p.gmt_refund || p.refund_fee) {
    return new Response("success", { status: 200 });
  }

  // 3. 归属校验：本地订单存在 + app_id + seller_id（配置了才校验）+ 金额
  const pay = getDb()
    .prepare("SELECT id, order_id, amount, status FROM payments WHERE out_trade_no = ?")
    .get(p.out_trade_no) as { id: number; order_id: number; amount: number; status: string } | undefined;
  if (!pay || p.app_id !== appId) return new Response("fail", { status: 200 });
  if (sellerId && p.seller_id && p.seller_id !== sellerId) return new Response("fail", { status: 200 });
  if (Number(p.total_amount) !== pay.amount) return new Response("fail", { status: 200 });

  // 4. 只有付款成功状态才入账（markPaid 幂等：非 created 状态拒绝迁移）
  if (p.trade_status === "TRADE_SUCCESS" || p.trade_status === "TRADE_FINISHED") {
    markPaid(pay.order_id, p.trade_no ?? "");
  }
  return new Response("success", { status: 200 });
}
