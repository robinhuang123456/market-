import Link from "next/link";

const SECTIONS = [
  {
    label: "我卖 · 主干",
    items: [
      { href: "/", label: "对话", exact: true },
      { href: "/orders", label: "订单" },
    ],
  },
  {
    label: "我卖 · 更多",
    items: [{ href: "/settings", label: "设置" }],
  },
  {
    label: "我买 · 管家替我买",
    items: [{ href: "/guest", label: "我的管家" }],
  },
  {
    label: "历史",
    items: [{ href: "/chats", label: "聊天记录" }],
  },
];

export function NavShell({ current, children }: { current: string; children: React.ReactNode }) {
  return (
    <div className="layout">
      <aside className="side">
        <div className="brand">自由市场</div>
        <div className="brand-sub">点对点网络 · 你的节点</div>
        {SECTIONS.map((s) => (
          <div key={s.label}>
            <div className="nav-section">{s.label}</div>
            {s.items.map((it) => (
              <Link
                key={it.href}
                href={it.href}
                className={`nav-item${current === it.href ? " on" : ""}`}
              >
                {it.label}
              </Link>
            ))}
          </div>
        ))}
        <div className="nav-section">网络</div>
        <Link href="/constitution" className="nav-item">
          宪法
        </Link>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
