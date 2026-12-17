import { ensureSeed, getDb } from "@/lib/db";
import { activePayment, markPaid } from "@/lib/pay";
import { alipayReady, queryTrade } from "@/lib/alipay";

// 同步回跳结果页（GET /pay/return）：只作支付结束通知，不作付款成功依据。
// 服务端主动查单确认真实状态；无订单上下文时展示安全中性状态，不报错不 404。
export const dynamic = "force-dynamic";

export default async function PayReturn({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  ensureSeed();
  const sp = await searchParams;
  const outTradeNo = String(sp.out_trade_no ?? "").trim();

  let state = "";
  let note = "";
  let amount = 0;

  if (!outTradeNo) {
    note = "回跳没带订单号——回到订单页看状态，或重新发起付款。";
  } else {
    const pay = getPay(outTradeNo);
    if (!pay) {
      note = "这个单号不在本节点的托管记录里——不确认任何支付结果。";
    } else {
      amount = pay.amount;
      if (pay.provider !== "alipay") {
        state = pay.status === "created" ? "waiting" : pay.status;
        note = `本机 ${pay.provider} 通道托管单。`;
      } else if (!alipayReady()) {
        note = "支付宝通道未配置，无法查询真实状态——不假装成功。";
        state = "unknown";
      } else {
        try {
          const q = await queryTrade(outTradeNo);
          state = q.state;
          if (q.state === "paid") {
            if (!q.totalAmount || Number(q.totalAmount) === pay.amount) {
              markPaid(pay.order_id, q.tradeNo);
              note = "支付宝确认付款成功——钱已入托管，卖家确认履约后 24h 申诉窗过自动放款。";
            } else {
              note = "支付宝侧金额与托管单不一致——拒绝入账（诚实校验）。";
              state = "unknown";
            }
          } else if (q.state === "waiting") {
            note = "还没付款完成——可以去收银台继续，或稍后回订单页查状态。";
          } else if (q.state === "closed") {
            note = "这笔交易已关闭。";
          } else {
            note = `状态查询中${q.raw ? `（${q.raw}）` : ""}——不判定成功，稍后回订单页再查。`;
          }
        } catch (e) {
          state = "unknown";
          note = `查询失败：${e instanceof Error ? e.message.slice(0, 120) : e}`;
        }
      }
    }
  }

  const label: Record<string, string> = {
    paid: "已入托管 ✓",
    waiting: "待支付",
    closed: "已关闭",
    unknown: "状态未知",
  };

  return (
    <div className="page" style={{ maxWidth: 560, margin: "60px auto", textAlign: "center" }}>
      <h1 style={{ fontSize: 22 }}>{state === "paid" ? "付款成功" : state === "waiting" ? "等待付款" : "支付结果"}</h1>
      <div className="muted" style={{ margin: "12px 0 4px" }}>
        {outTradeNo ? `托管单 ${outTradeNo}${amount ? ` · ¥${amount}` : ""}` : ""}
      </div>
      <div style={{ margin: "16px 0", fontSize: 16 }}>{note}</div>
      {state && <span className={`badge ${state === "paid" ? "green" : state === "waiting" ? "amber" : "red"}`}>{label[state] ?? state}</span>}
      <div style={{ marginTop: 24 }}>
        <a className="btn primary" href="/orders">
          回订单页
        </a>
      </div>
      <div className="muted small" style={{ marginTop: 16 }}>
        付款成功以支付宝验签通知/服务端查单为准——本页只是回跳提示。
      </div>
    </div>
  );
}

function getPay(outTradeNo: string) {
  return getDb()
    .prepare("SELECT id, order_id, amount, provider, status FROM payments WHERE out_trade_no = ?")
    .get(outTradeNo) as { id: number; order_id: number; amount: number; provider: string; status: string } | undefined;
}
