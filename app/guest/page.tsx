import { NavShell } from "@/components/nav-shell";
import { BuyerChat } from "@/components/buyer-chat";
import { SESSION_COOKIE, readSession } from "@/lib/auth";
import { getDb, ensureSeed } from "@/lib/db";
import { sweepSettlements } from "@/lib/pay";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

// 买家侧：主人与自己的管家 Agent（AgentA）。排序在主人侧，没有竞价排名。
export const dynamic = "force-dynamic";

export default async function Guest() {
  ensureSeed();
  sweepSettlements();
  const store = await cookies();
  const uid = readSession(store.get(SESSION_COOKIE)?.value);
  if (!uid) redirect("/login?next=/guest");
  const db = getDb();
  const u = db.prepare("SELECT credit, persona FROM users WHERE id = ?").get(uid) as
    | { credit: number; persona: string }
    | undefined;
  let persona: { prefer?: string; budget_band?: string } = {};
  try {
    persona = JSON.parse(u?.persona ?? "{}");
  } catch {
    /* 画像空也照常工作 */
  }

  return (
    <NavShell current="/guest">
      <div className="page-title">我的管家</div>
      <div className="page-sub">
        信誉分 {u?.credit ?? 600} · 偏好：{persona.prefer || "未设置（去设置页写）"} · 预算带：
        {persona.budget_band || "未设置"}
      </div>
      <div className="card">
        <BuyerChat />
      </div>
      <div className="card">
        <div className="card-title">管家的权限边界</div>
        <ul className="small muted" style={{ paddingLeft: 20 }}>
          <li>预算带内、买过、候选唯一 → 自动成交并托管付款（你说「满意就直接付」）</li>
          <li>候选接近 / 超预算带 / 首次品类 → 停下来问你（审批卡）</li>
          <li>它只和卖家 Agent 谈，碰不到卖家的主人；卖家击穿底价也要卖家主人点头</li>
        </ul>
      </div>
    </NavShell>
  );
}
