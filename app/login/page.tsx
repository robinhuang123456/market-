"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function Login() {
  const router = useRouter();
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!pw || busy) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (data.ok) {
        const next = new URLSearchParams(window.location.search).get("next") ?? "/";
        router.push(next);
        router.refresh();
      } else {
        setErr(data.error ?? "密码不对");
      }
    } catch {
      setErr("网络不通");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ maxWidth: 360, margin: "120px auto", padding: "0 16px" }}>
      <div className="brand" style={{ fontSize: 22 }}>
        自由市场
      </div>
      <div className="brand-sub" style={{ marginBottom: 24 }}>
        点对点网络 · 你的节点 —— 登录后 Agent 开始替你干活
      </div>
      <div className="card">
        <label>主人密码</label>
        <input
          type="password"
          value={pw}
          autoFocus
          placeholder="演示密码 demo1234"
          onChange={(e) => setPw(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
        {err && <div className="warn-text small" style={{ marginTop: 8 }}>{err}</div>}
        <div className="mt16">
          <button className="btn primary" style={{ width: "100%" }} onClick={submit} disabled={busy || !pw}>
            {busy ? "验证中…" : "进入"}
          </button>
        </div>
        <div className="muted small mt16">连续失败 5 次锁 15 分钟。</div>
      </div>
    </div>
  );
}
