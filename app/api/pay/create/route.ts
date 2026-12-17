import { NextResponse } from "next/server";
import { getDb, ensureSeed } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { createEscrow, markPaid } from "@/lib/pay";
import { alipayReady, pagePayForm, alipayMode } from "@/lib/alipay";

// 托管付款：
//  · 配了支付宝 Key → 真钱通道：创建托管单，返回收银台表单（浏览器渲染提交），
//    付款成功以验签通知/服务端查单为准——本接口绝不提前标记已付款
//  · 没配 Key → simulate 兜底（诚实标注），创建即入托管
export async function POST(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as { orderId?: number };
  const db = getDb();
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(body.orderId)) as
    | { id: number; price: number; qty: number; buyer_user_id: number; listing_name?: string; item_name?: string }
    | undefined;
  if (!order) return NextResponse.json({ error: "订单不存在" });
  if (order.buyer_user_id && order.buyer_user_id !== user.id) {
    return NextResponse.json({ error: "不是你的订单" });
  }
  const existing = db
    .prepare("SELECT status, out_trade_no, provider FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1")
    .get(order.id) as { status: string; out_trade_no: string; provider: string } | undefined;
  if (existing && existing.status !== "created") {
    return NextResponse.json({ error: `资金已在流程中（${existing.status}），不能重复付款` });
  }
  const total = Math.round(order.price * order.qty * 100) / 100;
  const subject = (order.listing_name || order.item_name || "自由市场订单") + ` · 订单#${order.id}`;

  if (alipayReady()) {
    // 复用未支付托管单号，避免支付宝侧同单多号
    const no = existing?.provider === "alipay" ? existing.out_trade_no : createEscrow(order.id, total, "alipay");
    try {
      const html = pagePayForm(no, total, subject);
      return NextResponse.json({
        ok: true,
        provider: "alipay",
        channelMode: alipayMode(),
        out_trade_no: no,
        amount: total,
        paymentHtml: html,
        note:
          alipayMode() === "sandbox"
            ? "沙箱收银台即将打开（测试环境，不收真钱）。付款成功以支付宝验签通知/查单为准，成功后自动入托管。"
            : "收银台即将打开。付款成功以支付宝验签通知/查单为准，成功后自动入托管。",
      });
    } catch (e) {
      return NextResponse.json({ error: `支付宝下单失败：${e instanceof Error ? e.message.slice(0, 120) : e}` });
    }
  }

  // simulate：创建即入托管（本机兜底，诚实标注）
  const no = existing?.provider === "simulate" ? existing.out_trade_no : createEscrow(order.id, total, "simulate");
  const ok = markPaid(order.id);
  if (!ok) return NextResponse.json({ error: "托管入账失败" });
  return NextResponse.json({
    ok: true,
    provider: "simulate",
    out_trade_no: no,
    amount: total,
    note: "本机 simulate 通道：钱已入托管，卖家确认履约后 24h 申诉窗过自动放款。配置支付宝 Key 后走真钱。",
  });
}
