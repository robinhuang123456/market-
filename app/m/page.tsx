"use client";

import { useState } from "react";
import Link from "next/link";
import { InterviewChat } from "@/components/interview-chat";
import { BuyerChat } from "@/components/buyer-chat";
import { ChatHistory } from "@/components/chat-history";

// 手机版：ChatGPT app 形态——顶部菜单抽屉，中间对话，输入框常驻。卖/买两顶帽子切换。
export default function Mobile() {
  const [drawer, setDrawer] = useState(false);
  const [mode, setMode] = useState<"sell" | "buy" | "history">("sell");

  return (
    <div className="m-shell">
      {drawer && (
        <div className="m-drawer" onClick={() => setDrawer(false)}>
          <div className="m-drawer-inner" onClick={(e) => e.stopPropagation()}>
            <div className="brand">自由市场</div>
            <div className="brand-sub">点对点网络 · 你的节点</div>
            <div className="nav-section">帽子</div>
            <a className={`nav-item${mode === "sell" ? " on" : ""}`} onClick={() => { setMode("sell"); setDrawer(false); }}>
              我卖 · 店长对话
            </a>
            <a className={`nav-item${mode === "buy" ? " on" : ""}`} onClick={() => { setMode("buy"); setDrawer(false); }}>
              我买 · 管家对话
            </a>
            <a className={`nav-item${mode === "history" ? " on" : ""}`} onClick={() => { setMode("history"); setDrawer(false); }}>
              聊天记录（只读）
            </a>
            <div className="nav-section">更多</div>
            <Link href="/orders" className="nav-item" onClick={() => setDrawer(false)}>订单</Link>
            <Link href="/settings" className="nav-item" onClick={() => setDrawer(false)}>设置</Link>
            <Link href="/constitution" className="nav-item" onClick={() => setDrawer(false)}>宪法</Link>
          </div>
        </div>
      )}
      <div className="m-top">
        <button className="btn small" onClick={() => setDrawer(true)}>☰</button>
        <div style={{ fontWeight: 700 }}>
          {mode === "sell" ? "店长 Agent" : mode === "buy" ? "管家 Agent" : "聊天记录"}
        </div>
        <span className="badge">{mode === "sell" ? "卖" : mode === "buy" ? "买" : "只读"}</span>
      </div>
      <div className="m-chat">
        {mode === "sell" ? <InterviewChat /> : mode === "buy" ? <BuyerChat /> : <ChatHistory />}
      </div>
    </div>
  );
}
