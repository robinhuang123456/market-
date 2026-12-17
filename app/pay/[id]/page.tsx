import { PayCheckout } from "@/components/pay-checkout";
import { getDb, ensureSeed } from "@/lib/db";

// 支付页（收银台）：展示订单金额与支付宝付款方式，等待用户支付。
// 真通道跳支付宝收银台；未配商户凭据时诚实标注沙箱演示。
export const dynamic = "force-dynamic";

export default async function PayPage({ params }: { params: Promise<{ id: string }> }) {
  ensureSeed();
  const { id } = await params;
  const db = getDb();
  const order = db
    .prepare(
      `SELECT o.*, COALESCE(NULLIF(o.listing_name,''), l.name) AS listing_name
       FROM orders o LEFT JOIN listings l ON l.id = o.listing_id WHERE o.id = ?`
    )
    .get(Number(id)) as
    | { id: number; item_name: string; listing_name: string; qty: number; unit: string; price: number; service_date: string }
    | undefined;

  if (!order) {
    return (
      <div style={{ padding: 40, textAlign: "center" }}>
        <div className="page-title">订单不存在</div>
        <div className="muted">我不会假装有这张订单。</div>
      </div>
    );
  }

  const total = Math.round(order.price * order.qty * 100) / 100;

  return (
    <div style={{ maxWidth: 440, margin: "40px auto", padding: "0 16px" }}>
      <div className="card">
        <div className="card-title">收银台 · 订单 #{order.id}</div>
        <div style={{ fontSize: 18, fontWeight: 700, margin: "8px 0" }}>{order.item_name}</div>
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
        </div>
        <div
          className="flex-between"
          style={{ margin: "16px 0", paddingTop: 14, borderTop: "1px dashed #3a4a42", fontSize: 22, fontWeight: 700 }}
        >
          <span>应付金额</span>
          <span style={{ color: "#ffc46a" }}>¥{total}</span>
        </div>

        <PayCheckout orderId={order.id} total={total} />
      </div>
      <div className="muted" style={{ fontSize: 12, textAlign: "center", marginTop: 14 }}>
        由自由市场提供担保交易 · 平台只做担保记账，资金由支付宝体系处理
      </div>
    </div>
  );
}
