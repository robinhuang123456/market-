import { NextResponse } from "next/server";
import { getDb, ensureSeed, creditAdjust } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { activePayment, startSettleWindow, sweepSettlements, cancelRefund, dispute, resolve } from "@/lib/pay";

// 订单操作（卖家侧）：履约确认 / 取消退款 / 申诉仲裁。资金状态机的非法迁移在这里被拒绝
export async function POST(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as {
    orderId?: number;
    action?: "done" | "cancel" | "dispute" | "resolve";
    refund?: boolean;
    reason?: string;
  };
  const db = getDb();
  const orderId = Number(body.orderId);
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as
    | { id: number; status: string; buyer_user_id: number; item_name: string }
    | undefined;
  if (!order) return NextResponse.json({ error: "订单不存在" });

  sweepSettlements();

  switch (body.action) {
    case "done": {
      // 履约确认 → 进入放款申诉窗（宪法6：诈骗成本 > 诈骗收益）
      if (order.status !== "confirmed") return NextResponse.json({ error: "订单状态不允许" });
      const ok = startSettleWindow(orderId);
      if (!ok) return NextResponse.json({ error: "资金不在托管中——等买家托管付款后再确认履约" });
      db.prepare("UPDATE orders SET status = 'done' WHERE id = ?").run(orderId);
      creditAdjust(order.buyer_user_id, 10, `履约完成 ${order.item_name}`);
      return NextResponse.json({ ok: true, note: "已进入 24h 申诉窗，窗过自动放款" });
    }
    case "cancel": {
      if (order.status === "done" || order.status === "cancelled") return NextResponse.json({ error: "订单已终态" });
      const ok = await cancelRefund(orderId);
      if (!ok) return NextResponse.json({ error: "当前资金状态不可退款" });
      db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(orderId);
      creditAdjust(order.buyer_user_id, -10, `订单取消 ${order.item_name}`);
      return NextResponse.json({ ok: true, note: "已取消并原路退款" });
    }
    case "dispute": {
      const ok = dispute(orderId, String(body.reason ?? "买家申诉"));
      if (!ok) return NextResponse.json({ error: "当前资金状态不可申诉" });
      return NextResponse.json({ ok: true, note: "申诉已记录，等仲裁" });
    }
    case "resolve": {
      const ok = await resolve(orderId, Boolean(body.refund));
      if (!ok) {
        return NextResponse.json({
          error:
            body.refund && activePayment(orderId)?.provider === "alipay"
              ? "支付宝退款没有成功（fund_change 未确认）——不假装已退款，请稍后重试或走退款查询"
              : "没有待仲裁的申诉",
        });
      }
      if (body.refund) {
        db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(orderId);
        creditAdjust(order.buyer_user_id, -15, `申诉败诉 ${order.item_name}`);
      }
      return NextResponse.json({ ok: true, note: body.refund ? "已判退款" : "已判放款" });
    }
    default:
      return NextResponse.json({ error: "未知操作" });
  }
}

export async function GET(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const rows = getDb()
    .prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 100")
    .all() as Record<string, unknown>[];
  return NextResponse.json({ orders: rows.map((r) => ({ ...r, pay: activePayment(Number(r.id))?.status ?? "" })) });
}
