import { NavShell } from "@/components/nav-shell";
import { ChatHistory } from "@/components/chat-history";

// PC 端只读历史：薄路由，数据走 /api/chats 只读 GET，直接渲染 /m 同款 chat-history 组件。
// 桌面壳三件事：内容 740px 居中、56px 栏头（聊天记录 + muted 只读，右侧不放按钮）、
// 正文 14.5px/1.6 容器级覆盖。容器不加描边、底色、阴影。
export const dynamic = "force-dynamic";

export default function Chats() {
  return (
    <NavShell current="/chats">
      <style>{`.chats-desktop .chat-box { max-height: none; flex: 1; margin-bottom: 0; }`}</style>
      <div
        className="chats-desktop"
        style={{
          maxWidth: 740,
          margin: "0 auto",
          height: "calc(100vh - 108px)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            height: 56,
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 16 }}>聊天记录</span>
            <span className="muted small">只读</span>
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0, display: "flex", fontSize: 14.5, lineHeight: 1.6 }}>
          <ChatHistory />
        </div>
      </div>
    </NavShell>
  );
}
