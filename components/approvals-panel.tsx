"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// 卖家待审批（越权必批的卖家侧）：买家 Agent 出价击穿底价 → 店主点头才成交
export function ApprovalsPanel({
  items,
}: {
  items: { id: string; title: string; detail: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");

  async function decide(id: string, decision: "approve" | "reject") {
    setBusy(id);
    try {
      await fetch("/api/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision }),
      });
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  if (items.length === 0) {
    return <div className="muted small">没有待审批的事——Agent 权限内的事它自己办了，越权的才会来找你。</div>;
  }
  return (
    <div>
      {items.map((a) => (
        <div key={a.id} className="approval-card mb16" style={{ maxWidth: "100%" }}>
          <div className="small">{a.title}</div>
          {a.detail && <div className="muted small">{a.detail}</div>}
          <div className="approval-options">
            <button className="btn primary small" disabled={busy === a.id} onClick={() => decide(a.id, "approve")}>
              同意，按此价成交
            </button>
            <button className="btn small danger" disabled={busy === a.id} onClick={() => decide(a.id, "reject")}>
              拒绝
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
