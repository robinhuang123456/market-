"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// 订单卡上的付款按钮：
//  · 支付宝通道 → 返回收银台 HTML 表单，浏览器渲染并自动提交跳支付宝
//  · simulate 通道 → 创建托管即入账（诚实标注）
export function PayButton({ orderId, loggedIn }: { orderId: number; loggedIn: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  if (!loggedIn) {
    return <div className="muted small">登录后付款（资金走托管，24 小时申诉窗）</div>;
  }

  async function pay() {
    setBusy(true);
    try {
      const res = await fetch("/api/pay/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; paymentHtml?: string; provider?: string; note?: string };
      if (!data.ok) {
        alert(data.error ?? "付款失败");
        return;
      }
      if (data.paymentHtml) {
        // 真钱通道：渲染支付宝下发的自动提交表单（禁止 URL 直跳）
        const c = document.createElement("div");
        c.innerHTML = data.paymentHtml;
        c.style.display = "none";
        document.body.appendChild(c);
        const f = c.querySelector("form");
        if (f) {
          f.submit();
          return; // 跳支付宝，回跳结果页接手
        }
        alert("收银台表单渲染失败——请截图联系排查");
        return;
      }
      alert(data.note ?? "钱已入托管");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button className="btn primary" disabled={busy} onClick={pay}>
      {busy ? "处理中…" : "托管付款"}
    </button>
  );
}
