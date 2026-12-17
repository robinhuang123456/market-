import { NextResponse } from "next/server";
import { getDb, ensureSeed } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { activePayment, markPaid } from "@/lib/pay";
import { alipayReady, queryTrade } from "@/lib/alipay";

// 服务端主动查单（notify 没配公网地址时的兜底确认链路）：
// 待支付/未知不报错、不判成功；TRADE_SUCCESS/FINISHED 且金额一致才入托管
export async function POST(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as { orderId?: number };
  const pay = activePayment(Number(body.orderId));
  if (!pay) return NextResponse.json({ error: "没有托管单" });
  if (pay.provider !== "alipay") {
    return NextResponse.json({ state: pay.status === "created" ? "waiting" : "paid", note: `本机 ${pay.provider} 通道` });
  }
  if (!alipayReady()) return NextResponse.json({ error: "支付宝通道未配置" });
  try {
    const q = await queryTrade(pay.out_trade_no);
    if (q.state === "paid") {
      if (q.totalAmount && Number(q.totalAmount) !== pay.amount) {
        return NextResponse.json({ state: "unknown", note: "支付宝侧金额与托管单不一致——拒绝入账（诚实校验）" });
      }
      markPaid(pay.order_id, q.tradeNo);
      return NextResponse.json({ state: "paid", note: "支付成功，钱已入托管（支付宝直连）" });
    }
    return NextResponse.json({
      state: q.state,
      note:
        q.state === "waiting"
          ? "买家还没付款，托管等着。"
          : q.state === "closed"
            ? "交易已关闭。"
            : `查询状态未知${q.raw ? `（${q.raw}）` : ""}——不判定成功，稍后可再查。`,
    });
  } catch (e) {
    return NextResponse.json({ state: "unknown", note: `查询失败：${e instanceof Error ? e.message.slice(0, 120) : e}` });
  }
}
