import { Presence } from "@/components/presence";
import { ensureSeed } from "@/lib/db";
import { sweepSettlements } from "@/lib/pay";

// 主界面 = 临在场景：小市/小稳情绪体的世界（不再是工具软件的页面）
export const dynamic = "force-dynamic";

export default function Home() {
  ensureSeed();
  sweepSettlements();
  return <Presence />;
}
