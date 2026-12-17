"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// 订单操作：卖家确认履约 → 进入放款申诉窗；取消 → 原路退；纠纷仲裁
export function OrderActions({
  order,
}: {
  order: { id: number; status: string; payStatus: string };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function act(action: string, extra?: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, action, ...extra }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!data.ok) alert(data.error ?? "操作失败");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const disputeLive = order.payStatus === "paid_escrow" || order.payStatus === "settling";

  return (
    <div className="row-actions">
      {order.status === "confirmed" && order.payStatus === "paid_escrow" && (
        <button className="btn primary small" disabled={busy} onClick={() => act("done")}>
          确认履约（进 24h 申诉窗）
        </button>
      )}
      {order.status === "confirmed" && ["created", ""].includes(order.payStatus) && (
        <span className="muted small">等买家付款</span>
      )}
      {order.status === "confirmed" && disputeLive && (
        <button className="btn small danger" disabled={busy} onClick={() => act("cancel")}>
          取消并退款
        </button>
      )}
      {order.status === "done" && <span className="badge green">已履约</span>}
      {order.status === "cancelled" && <span className="badge red">已取消</span>}
    </div>
  );
}

// 纠纷仲裁（买家申诉后出现）
export function DisputeResolve({ orderId }: { orderId: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function act(refund: boolean) {
    setBusy(true);
    try {
      await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, action: "resolve", refund }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="approval-options">
      <span className="badge red">买家申诉中</span>
      <button className="btn small" disabled={busy} onClick={() => act(false)}>
        判卖家赢（放款）
      </button>
      <button className="btn small danger" disabled={busy} onClick={() => act(true)}>
        判买家赢（退款）
      </button>
    </div>
  );
}
