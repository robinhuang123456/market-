import { NavShell } from "@/components/nav-shell";
import { OrderActions, DisputeResolve } from "@/components/orders-actions";
import { getDb, ensureSeed } from "@/lib/db";
import { activePayment, sweepSettlements } from "@/lib/pay";
import { catOf, fulfillVerb } from "@/lib/law";

// 订单主干：履约确认 → 24h 申诉窗 → 自动放款；取消即退款；纠纷仲裁
export const dynamic = "force-dynamic";

const PAY_LABEL: Record<string, { text: string; cls: string }> = {
  created: { text: "待付款", cls: "" },
  paid_escrow: { text: "已托管", cls: "green" },
  settling: { text: "申诉窗中", cls: "warn" },
  settled: { text: "已放款", cls: "green" },
  refunded: { text: "已退款", cls: "red" },
  disputed: { text: "申诉中", cls: "red" },
};

export default async function Orders() {
  ensureSeed();
  sweepSettlements();
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT o.*, COALESCE(NULLIF(o.listing_name,''), l.name) AS listing_name, l.category, l.owner_id
       FROM orders o LEFT JOIN listings l ON l.id = o.listing_id
       ORDER BY o.id DESC LIMIT 100`
    )
    .all() as {
    id: number;
    listing_name: string;
    category: string;
    owner_id: number;
    item_name: string;
    qty: number;
    unit: string;
    service_date: string;
    ref_price: number;
    price: number;
    status: string;
    source: string;
    buyer_user_id: number;
    created_at: string;
  }[];

  return (
    <NavShell current="/orders">
      <div className="page-title">订单</div>
      <div className="page-sub">
        资金托管 · 履约确认后进入 24 小时申诉窗，窗过自动放款 · {fulfillVerb(catOf("hotel"))}动作按类目呈现
      </div>
      <div className="card">
        {rows.length === 0 ? (
          <div className="muted small">还没有订单。</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>商品</th>
                <th>数量</th>
                <th>日期</th>
                <th>成交价</th>
                <th>资金</th>
                <th>来源</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => {
                const pay = activePayment(o.id);
                const pl = PAY_LABEL[pay?.status ?? ""] ?? { text: "未付款", cls: "" };
                return (
                  <tr key={o.id}>
                    <td className="small muted">{o.id}</td>
                    <td>
                      {o.item_name}
                      <div className="muted small">
                        {o.listing_name} · ¥{o.ref_price} 锚价
                      </div>
                    </td>
                    <td>
                      {o.qty} {o.unit}
                    </td>
                    <td className="small">{o.service_date}</td>
                    <td>
                      ¥{Math.round(o.price * o.qty * 100) / 100}
                      <div className="muted small">¥{o.price}/单位</div>
                    </td>
                    <td>
                      <span className={`badge ${pl.cls}`}>{pl.text}</span>
                      {pay?.status === "disputed" && pay.dispute_reason && (
                        <div className="small muted">{pay.dispute_reason}</div>
                      )}
                    </td>
                    <td>
                      <span className="badge">{o.source === "a2a" ? "跨节点" : "本机"}</span>
                    </td>
                    <td>
                      {pay?.status === "disputed" ? (
                        <DisputeResolve orderId={o.id} />
                      ) : (
                        <OrderActions
                          order={{ id: o.id, status: o.status, payStatus: pay?.status ?? "" }}
                        />
                      )}
                      <div className="small muted mt16">
                        <a href={`/card/${o.id}`}>订单卡</a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </NavShell>
  );
}
