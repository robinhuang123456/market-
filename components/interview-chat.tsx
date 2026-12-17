"use client";

import { useEffect, useRef, useState } from "react";

// 模块1：上架访谈——主人与自己的店长 Agent 的唯一对话窗
// 客户端持 draft 状态（Agent 把主人说过的每一句拼成商品卡），齐了请主人确认才上架

interface Msg {
  role: "me" | "ai";
  content: string;
}

export function InterviewChat() {
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      role: "ai",
      content:
        "我是你的店长 Agent。想卖什么，想到哪说到哪——名字、价格、赔付承诺，碎片信息我来拼。拼齐了给你看完整商品卡，你点头才上架。",
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [committed, setCommitted] = useState(false);
  const draftRef = useRef<Record<string, unknown> | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight });
  }, [msgs]);

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setMsgs((m) => [...m, { role: "me", content: text }]);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/interview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, draft: draftRef.current }),
      });
      const data = (await res.json()) as { reply?: string; draft?: Record<string, unknown>; done?: boolean; error?: string };
      if (data.draft) draftRef.current = data.draft;
      if (data.done) setDone(true);
      setMsgs((m) => [...m, { role: "ai", content: data.reply ?? data.error ?? "（没有回应，再试一次）" }]);
    } catch {
      setMsgs((m) => [...m, { role: "ai", content: "网络不通，这句没送到。" }]);
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/interview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commit: true, draft: draftRef.current }),
      });
      const data = (await res.json()) as { reply?: string; committed?: boolean; error?: string };
      if (data.committed) setCommitted(true);
      setMsgs((m) => [...m, { role: "ai", content: data.reply ?? data.error ?? "上架失败，再试一次。" }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="chat-box" ref={boxRef}>
        {msgs.map((m, i) => (
          <div key={i} className={`bubble${m.role === "me" ? " me" : ""}`}>
            {m.content}
          </div>
        ))}
        {busy && <div className="bubble muted small">对方输入中…</div>}
      </div>
      {done && !committed && (
        <div className="approval-card" style={{ maxWidth: "100%" }}>
          <div className="small">商品卡已拼齐。上架后即标记在售，全网对等 Agent 可检索。</div>
          <div className="approval-options">
            <button className="btn primary small" onClick={commit} disabled={busy}>
              确认上架
            </button>
            <button
              className="btn small"
              onClick={() => {
                draftRef.current = null;
                setDone(false);
                setMsgs((m) => [...m, { role: "ai", content: "好，推倒重来。想卖什么？" }]);
              }}
            >
              重新访谈
            </button>
          </div>
        </div>
      )}
      <div className="chat-input-row">
        <input
          value={input}
          placeholder={committed ? "已上架。想再上一个，直接开始说" : "比如：海景大床房 平台价468 底价380"}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send(input)}
          disabled={busy}
        />
        <button className="btn primary" onClick={() => send(input)} disabled={busy || !input.trim()}>
          发送
        </button>
      </div>
    </div>
  );
}
