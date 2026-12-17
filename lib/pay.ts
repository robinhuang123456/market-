import { getDb, LAW } from "./db";
import { alipayReady, refundTrade } from "./alipay";

// 资金托管状态机（宪法：平台无资金池，钱走支付通道直连；本机兜底 simulate 诚实标注）
// created → paid_escrow → settling(申诉窗) → settled / refunded / disputed → settled|refunded

export type PayStatus = "created" | "paid_escrow" | "settling" | "settled" | "refunded" | "disputed";

const FLOW: Record<PayStatus, PayStatus[]> = {
  created: ["paid_escrow", "refunded"],
  paid_escrow: ["settling", "refunded", "disputed"],
  settling: ["settled", "disputed", "refunded"],
  disputed: ["settled", "refunded"],
  settled: [],
  refunded: [],
};

export function activePayment(orderId: number) {
  return (
    getDb()
      .prepare("SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1")
      .get(orderId) as
    | { id: number; order_id: number; status: PayStatus; amount: number; settle_at: string; provider: string; out_trade_no: string; dispute_reason: string }
    | undefined
  );
}

export function createEscrow(orderId: number, amount: number, provider?: string): string {
  const db = getDb();
  const no = `MKT${Date.now()}${orderId}`;
  const p = provider ?? (alipayReady() ? "alipay" : "simulate");
  db.prepare("INSERT INTO payments (order_id, out_trade_no, provider, amount, status) VALUES (?, ?, ?, ?, 'created')").run(orderId, no, p, amount);
  return no;
}

export function markPaid(orderId: number, tradeNo = `SIM${Date.now()}`): boolean {
  const db = getDb();
  const p = activePayment(orderId);
  if (!p || p.status !== "created") return false; // 非法迁移拒绝
  db.prepare("UPDATE payments SET status = 'paid_escrow', trade_no = ? WHERE id = ?").run(tradeNo, p.id);
  return true;
}

// 放款申诉窗：入住/履约确认后进入 settling，窗过才 settled（sweep 由页面加载惰性触发）
export function startSettleWindow(orderId: number) {
  const db = getDb();
  const p = activePayment(orderId);
  if (!p || p.status !== "paid_escrow") return false;
  const at = new Date(Date.now() + LAW.SETTLEMENT_WINDOW_HOURS * 3600_000).toISOString();
  db.prepare("UPDATE payments SET status = 'settling', settle_at = ? WHERE id = ?").run(at, p.id);
  return true;
}

export function sweepSettlements() {
  const db = getDb();
  const rows = db
    .prepare("SELECT id, order_id FROM payments WHERE status = 'settling' AND settle_at != ''")
    .all() as { id: number; order_id: number; settle_at: string }[];
  const now = Date.now();
  for (const r of rows) {
    if (new Date(r.settle_at).getTime() <= now) {
      db.prepare("UPDATE payments SET status = 'settled' WHERE id = ?").run(r.id);
    }
  }
}

export function dispute(orderId: number, reason: string): boolean {
  const db = getDb();
  const p = activePayment(orderId);
  if (!p || !FLOW[p.status]?.includes("disputed")) return false;
  db.prepare("UPDATE payments SET status = 'disputed', dispute_reason = ? WHERE id = ?").run(reason, p.id);
  return true;
}

export async function resolve(orderId: number, refund: boolean): Promise<boolean> {
  const db = getDb();
  const p = activePayment(orderId);
  if (!p || p.status !== "disputed") return false;
  // 真钱通道：退款必须真退给买家（支付宝原路退回），退不成不假装已退款
  if (refund && p.provider === "alipay" && alipayReady()) {
    const outRequestNo = `${p.out_trade_no}R`;
    const r = await refundTrade(p.out_trade_no, p.amount, outRequestNo, "申诉裁定退款");
    if (!r.ok || !r.fundChange) return false; // fund_change=N 时应走退款查询确认；这里诚实拒绝标记
  }
  db.prepare("UPDATE payments SET status = ? WHERE id = ?").run(refund ? "refunded" : "settled", p.id);
  return true;
}

export async function cancelRefund(orderId: number): Promise<boolean> {
  const db = getDb();
  const p = activePayment(orderId);
  if (!p || !FLOW[p.status]?.includes("refunded")) return false;
  if (p.provider === "alipay" && alipayReady()) {
    const r = await refundTrade(p.out_trade_no, p.amount, `${p.out_trade_no}C`, "买家取消订单退款");
    if (!r.ok || !r.fundChange) return false;
  }
  db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(p.id);
  return true;
}
