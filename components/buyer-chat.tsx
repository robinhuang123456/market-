"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GenUICard } from "./genui";
import { AgentAvatar } from "./agent-avatar";

// 模块3/4：买家唯一窗口——主人与自己的管家 Agent（AgentA）
// 简单的自动成交；不确定的出审批卡（越权必批，买卖两侧对称）

interface Msg {
  role: "me" | "ai";
  content: string;
}

interface Approval {
  id: string;
  options: string[];
}

export function BuyerChat() {
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      role: "ai",
      content:
        "我是你的管家。直接说需求就行，比如「帮我订海景大床房，预算 500，满意就直接付」——我去和卖家的 Agent 谈价，谈妥的自动办，拿不准的拿来问你。",
    },
  ]);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [viz, setViz] = useState<object | null>(null);
  const [mood, setMood] = useState("calm");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  // GenUI 动作处理器：批准/驳回直接续上审批流（choice 999 = 拒绝）
  const vizHandlers = useMemo(
    () => ({
      approve: (p: Record<string, unknown>) => void push({ resolveApprovalId: String(p.approvalId), choice: 0 }, "批准成交"),
      reject: (p: Record<string, unknown>) => void push({ resolveApprovalId: String(p.approvalId), choice: 999 }, "驳回"),
      refresh: () => void push({ message: "今天销售额多少" }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight });
  }, [msgs]);

  async function push(body: Record<string, unknown>, echo?: string) {
    setBusy(true);
    if (echo) setMsgs((m) => [...m, { role: "me", content: echo }]);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as {
        reply?: string;
        approvalId?: string;
        options?: string[];
        viz?: object;
        mood?: string;
        error?: string;
      };
      if (data.approvalId && data.options) {
        setApproval({ id: data.approvalId, options: data.options });
      } else {
        setApproval(null);
      }
      setViz(data.viz ?? null);
      setMood(data.mood ?? "calm");
      setMsgs((m) => [...m, { role: "ai", content: data.reply ?? data.error ?? "（没有回应）" }]);
    } catch {
      setMsgs((m) => [...m, { role: "ai", content: "网络不通，这句没送到。" }]);
    } finally {
      setBusy(false);
    }
  }

  function send() {
    const t = input.trim();
    if (!t || busy) return;
    setInput("");
    void push({ message: t }, t);
  }

  function choose(i: number, label: string) {
    if (!approval || busy) return;
    const a = approval;
    setApproval(null);
    void push({ resolveApprovalId: a.id, choice: i }, label);
  }

  return (
    <div>
      <div className="agent-row">
        <AgentAvatar mood={mood} name="小稳" talking={busy} />
        <div className="agent-viz">{viz && <GenUICard spec={viz} handlers={vizHandlers} />}</div>
      </div>
      <div className="chat-box" ref={boxRef}>
        {msgs.map((m, i) => (
          <div key={i} className={`bubble${m.role === "me" ? " me" : ""}`}>
            {m.content}
          </div>
        ))}
        {busy && <div className="bubble muted small">管家在办…</div>}
      </div>
      {viz && <GenUICard spec={viz} handlers={vizHandlers} />}
      {approval && (
        <div className="approval-card">
          <div className="small">管家拿不准，等你拍板：</div>
          <div className="approval-options">
            {approval.options.map((o, i) => (
              <button key={i} className="btn small" onClick={() => choose(i, o)} disabled={busy}>
                {o}
              </button>
            ))}
            {!approval.options.some((o) => /先不买|算了/.test(o)) && (
              <button className="btn small danger" onClick={() => choose(approval.options.length, "取消")} disabled={busy}>
                先不买
              </button>
            )}
          </div>
        </div>
      )}
      <div className="chat-input-row">
        <input
          value={input}
          placeholder="说需求：想买什么 / 预算多少 / 满意就直接付"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          disabled={busy}
        />
        <button className="btn primary" onClick={send} disabled={busy || !input.trim()}>
          发送
        </button>
      </div>
    </div>
  );
}
