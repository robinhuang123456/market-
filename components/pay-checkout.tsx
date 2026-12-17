"use client";

import { useState } from "react";

// 支付页收银台：展示支付宝付款方式，等待用户确认支付。
// 真通道 → 渲染支付宝下发的自动提交表单跳收银台；simulate → 诚实标注走模拟托管。
export function PayCheckout({ orderId, total }: { orderId: number; total: number }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  async function pay() {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/pay/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; paymentHtml?: string; provider?: string; note?: string };
      if (!data.ok) {
        setNote(data.error ?? "付款失败");
        return;
      }
      if (data.paymentHtml) {
        const c = document.createElement("div");
        c.innerHTML = data.paymentHtml;
        c.style.display = "none";
        document.body.appendChild(c);
        const f = c.querySelector("form");
        if (f) {
          f.submit();
          return; // 跳支付宝收银台
        }
        setNote("收银台表单渲染失败");
        return;
      }
      setNote(data.note ?? "钱已入托管");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div
        style={{
          border: "1.5px solid #1677ff",
          borderRadius: 10,
          padding: "14px 16px",
          display: "flex",
          alignItems: "center",
          gap: 12,
          background: "rgba(22,119,255,.06)",
        }}
      >
        <span
          style={{
            width: 34,
            height: 34,
            borderRadius: 8,
            background: "#1677ff",
            color: "#fff",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            fontSize: 18,
          }}
        >
          支
        </span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 600 }}>支付宝付款</div>
          <div className="muted" style={{ fontSize: 12 }}>
            跳转支付宝收银台完成付款 · 资金先进托管
          </div>
        </div>
        <span style={{ color: "#1677ff", fontSize: 18 }}>◉</span>
      </div>

      <button
        className="btn primary"
        disabled={busy}
        onClick={pay}
        style={{ width: "100%", marginTop: 16, padding: "12px 0", fontSize: 15 }}
      >
        {busy ? "正在跳转…" : `确认支付 ¥${total}`}
      </button>
      {note && <div className="muted small" style={{ marginTop: 10 }}>{note}</div>}
      <div className="muted" style={{ fontSize: 12, marginTop: 14, lineHeight: 1.8 }}>
        支付完成后钱不会直接给卖家：履约确认后有 24 小时申诉窗，窗过才放款；货不对板可申诉退款。
      </div>
    </div>
  );
}
