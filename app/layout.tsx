import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "自由市场 · 你的 Agent 替你交易",
  description: "点对点去中心化交易网络：主人A ↔ AgentA ↔ AgentB ↔ 主人B",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
