"use client";

import { useEffect, useRef, useState } from "react";

// 只读历史：主人与自家 Agent 的落库对话。纯浏览——没有输入框，不能在这里继续聊。
// 角色靠结构区分：me 右侧绿色 / ai 左侧普通 / note 居中弱化。分页游标 = messages.id。
interface Item {
  id: number;
  conversation_id: number;
  role: string;
  content: string;
  ts: string;
  side: string;
  conv_created_at: string;
}

const PAGE = 50;

export function ChatHistory() {
  const [items, setItems] = useState<Item[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const topRef = useRef<HTMLDivElement>(null);

  const load = async (beforeId: number) => {
    setLoading(true);
    setErr("");
    try {
      const res = await fetch(`/api/chats?limit=${PAGE}${beforeId ? `&before_id=${beforeId}` : ""}`);
      const data = (await res.json()) as { items?: Item[]; hasMore?: boolean; error?: string };
      if (data.error) setErr(data.error);
      setItems((prev) => [...prev, ...(data.items ?? [])]);
      setHasMore(Boolean(data.hasMore));
    } catch {
      setErr("历史没拉下来，再点一次。");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(0);
  }, []);

  // 同一页内按会话分组（接口按 id 倒序给，页内反转成时间正序再分组）
  const groups: { convId: number; side: string; convTime: string; msgs: Item[] }[] = [];
  for (const it of [...items].reverse()) {
    const last = groups[groups.length - 1];
    if (last && last.convId === it.conversation_id) last.msgs.push(it);
    else groups.push({ convId: it.conversation_id, side: it.side, convTime: it.conv_created_at, msgs: [it] });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="card" style={{ margin: "8px 0" }}>
        <span className="badge warn">只读</span>
        <span className="small muted"> 这里只能翻过去的对话，不能继续聊——要聊回对话页。</span>
      </div>
      <div className="chat-box" ref={topRef} style={{ flex: 1 }}>
        {err && <div className="bubble muted small">{err}</div>}
        {!err && groups.length === 0 && !loading && (
          <div className="muted small">还没有落库的对话。管家对话会自动记在这里。</div>
        )}
        {groups.map((g) => (
          <div key={g.convId}>
            <div className="small muted" style={{ margin: "8px 0 4px" }}>
              会话 #{g.convId} · {g.side === "buy" ? "管家（买）" : "店长（卖）"} · 开始于 {g.convTime}
            </div>
            {g.msgs.map((m) => (
              <div
                key={m.id}
                className={`bubble${m.role === "me" ? " me" : ""}${m.role === "note" ? " muted small" : ""}`}
                title={m.ts}
                style={m.role === "note" ? { textAlign: "center" } : undefined}
              >
                {m.content}
              </div>
            ))}
          </div>
        ))}
        {loading && items.length === 0 && <div className="bubble muted small">读取中…</div>}
        {!loading && hasMore && (
          <div style={{ textAlign: "center", margin: "8px 0" }}>
            <button className="btn small" onClick={() => load(items[items.length - 1].id)}>
              加载更早
            </button>
          </div>
        )}
        {loading && items.length > 0 && (
          <div style={{ textAlign: "center", margin: "8px 0" }}>
            <button className="btn small" disabled>
              加载中…
            </button>
          </div>
        )}
        {!loading && !hasMore && items.length > 0 && (
          <div className="small muted" style={{ textAlign: "center", margin: "8px 0" }}>
            已到最早
          </div>
        )}
      </div>
    </div>
  );
}
