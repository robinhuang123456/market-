import { PayButton } from "@/components/pay-button";
import { SESSION_COOKIE, readSession } from "@/lib/auth";
import { getDb, ensureSeed } from "@/lib/db";
import { activePayment } from "@/lib/pay";
import { cookies } from "next/headers";
import { LAW } from "@/lib/law";

// 订单卡：可分享的 H5。钱走托管，卖家看不到钱直到申诉窗过。
export const dynamic = "force-dynamic";

const STEPS = ["created", "paid_escrow", "settling", "settled"] as const;
const STEP_LABEL: Record<string, string> = {
  created: "创建",
  paid_escrow: "已托管",
  settling: "申诉窗（24h）",
  settled: "已放款",
  refunded: "已退款",
  disputed: "申诉中",
};

export default async function Card({ params }: { params: Promise<{ id: string }> }) {
  ensureSeed();
  const { id } = await params;
  const db = getDb();
  const order = db
    .prepare(
      `SELECT o.*, COALESCE(NULLIF(o.listing_name,''), l.name) AS listing_name,
              COALESCE(NULLIF(o.guarantee,''), l.guarantee_text) AS guarantee_text, l.category
       FROM orders o LEFT JOIN listings l ON l.id = o.listing_id WHERE o.id = ?`
    )
    .get(Number(id)) as
    | {
        id: number;
        item_name: string;
        listing_name: string;
        guarantee_text: string;
        qty: number;
        unit: string;
        service_date: string;
        ref_price: number;
        price: number;
        status: string;
        source: string;
      }
    | undefined;

  if (!order) {
    return (
      <div style={{ padding: 40, textAlign: "center" }}>
        <div className="page-title">订单不存在</div>
        <div className="muted">我不会假装有这张卡。</div>
      </div>
    );
  }

  const pay = activePayment(order.id);
  const store = await cookies();
  const loggedIn = Boolean(readSession(store.get(SESSION_COOKIE)?.value));
  const total = Math.round(order.price * order.qty * 100) / 100;

  return (
    <div style={{ maxWidth: 480, margin: "40px auto", padding: "0 16px" }}>
      <div className="card">
        <div className="flex-between">
          <div className="card-title">订单卡 #{order.id}</div>
          <span className="badge">{order.source === "a2a" ? "跨节点成交" : "本机成交"}</span>
        </div>
        <div style={{ fontSize: 20, fontWeight: 700, margin: "8px 0" }}>{order.item_name}</div>
        <div className="muted small">{order.listing_name}</div>
        <div className="mt16 small">
          <div className="flex-between">
            <span className="muted">数量</span>
            <span>
              {order.qty} {order.unit}
            </span>
          </div>
          <div className="flex-between">
            <span className="muted">履约日期</span>
            <span>{order.service_date}</span>
          </div>
          <div className="flex-between">
            <span className="muted">锚价</span>
            <span>¥{order.ref_price}/单位</span>
          </div>
          <div className="flex-between">
            <span className="muted">成交价</span>
            <span>¥{order.price}/单位</span>
          </div>
          <div className="flex-between" style={{ fontSize: 16, fontWeight: 600 }}>
            <span>合计</span>
            <span className="ok-text">¥{total}</span>
          </div>
        </div>
        <div className="mt16 small muted">赔付承诺：{order.guarantee_text || "—"}</div>
      </div>

      <div className="card">
        <div className="card-title">资金状态</div>
        {!pay ? (
          <div className="muted small">尚未付款</div>
        ) : (
          <>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {STEPS.map((s) => {
                const reached = STEPS.indexOf(pay.status as (typeof STEPS)[number]) >= STEPS.indexOf(s);
                return (
                  <span key={s} className={`badge${reached ? " green" : ""}`}>
                    {STEP_LABEL[s]}
                  </span>
                );
              })}
              {["refunded", "disputed"].includes(pay.status) && (
                <span className="badge red">{STEP_LABEL[pay.status]}</span>
              )}
            </div>
            <div className="muted small mt16">
              渠道：{pay.provider === "simulate" ? "模拟托管（演示）" : pay.provider} · 单号 {pay.out_trade_no}
            </div>
          </>
        )}
        <div className="muted small mt16">
          宪法保障：钱先进托管，履约确认后有 {LAW.SETTLEMENT_WINDOW_HOURS} 小时申诉窗，窗过才放款。
        </div>
        {(!pay || pay.status === "created") && (
          <div className="mt16">
            <PayButton orderId={order.id} loggedIn={loggedIn} />
          </div>
        )}
      </div>
    </div>
  );
}
