import { NextResponse } from "next/server";
import { getDb, ensureSeed, creditAdjust } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { createEscrow, markPaid } from "@/lib/pay";
import { verifyMandate } from "@/lib/ap2";

// 卖家审批（越权必批的卖家侧）：底价被击穿 → 店主点头后代码自动成交，Agent 不碰钱
export async function GET(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const rows = getDb()
    .prepare("SELECT id, title, detail, ts FROM approvals WHERE side = 'seller' AND user_id = ? AND decision = '' ORDER BY ts DESC")
    .all(user.id) as { id: string; title: string; detail: string; ts: number }[];
  return NextResponse.json({ approvals: rows.map((r) => ({ ...r })) });
}

export async function POST(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as { id?: string; decision?: "approve" | "reject" };
  const db = getDb();
  const appr = db
    .prepare("SELECT * FROM approvals WHERE id = ? AND user_id = ? AND decision = ''")
    .get(String(body.id ?? ""), user.id) as
    | { id: string; payload: string }
    | undefined;
  if (!appr) return NextResponse.json({ error: "审批不存在或已处理" });

  // AP2 校验：mandate 无效 → 拒批（宪法：越权单必须有可验证授权）
  const parsed0 = JSON.parse(appr.payload) as { mandate?: Parameters<typeof verifyMandate>[0]; sig?: string };
  if (!verifyMandate(parsed0.mandate, parsed0.sig)) {
    db.prepare("UPDATE approvals SET decision = 'rejected:mandate_invalid' WHERE id = ?").run(appr.id);
    return NextResponse.json({ ok: false, note: "授权凭证校验失败——没有有效授权的单不落。" }, { status: 403 });
  }

  const decision = body.decision === "approve" ? "approved" : "rejected";
  db.prepare("UPDATE approvals SET decision = ? WHERE id = ?").run(decision, appr.id);

  if (body.decision !== "approve") {
    return NextResponse.json({ ok: true, note: "已拒绝——对方 Agent 会收到如实回复" });
  }

  // 同意 → 按 payload 的成交要素落单（价格就是买家 Agent 的出价）
  const p = JSON.parse(appr.payload) as {
    listingId: number;
    itemId: number;
    itemName: string;
    listingName?: string;
    guarantee?: string;
    offer: number;
    refPrice: number;
    qty: number;
    unit: string;
    serviceDate: string;
    buyerUserId: number;
    autoPay: boolean;
    mandate?: Parameters<typeof verifyMandate>[0];
    sig?: string;
  };
  const info = db
    .prepare(
      `INSERT INTO orders (buyer_user_id, listing_id, item_id, item_name, qty, unit, service_date, ref_price, price, status, auto_pay, source, peer_ref, listing_name, guarantee)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, 'local', '', ?, ?)`
    )
    .run(p.buyerUserId, p.listingId, p.itemId, p.itemName, p.qty, p.unit, p.serviceDate, p.refPrice, p.offer, p.autoPay ? 1 : 0, p.listingName ?? "", p.guarantee ?? "");
  const orderId = Number(info.lastInsertRowid);
  creditAdjust(p.buyerUserId, 5, `成交（店主特批价）${p.itemName}`);
  if (p.autoPay) {
    createEscrow(orderId, Math.round(p.offer * p.qty * 100) / 100);
    markPaid(orderId);
  }
  return NextResponse.json({ ok: true, orderId, note: `已按 ¥${p.offer} 成交，订单卡 /card/${orderId}` });
}
