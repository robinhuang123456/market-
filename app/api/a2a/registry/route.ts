import { NextResponse } from "next/server";
import { getDb, ensureSeed } from "@/lib/db";
import { peersQuery, registerPeer, heartbeatPeers, myNodeId, A2A_PROTOCOL } from "@/lib/a2a";
import { currentUser } from "@/lib/auth";

// 节点发现：登记（验真+传染）/ 查询（纯索引——规则和资金永不经过它，不掉进中心化目录的老坑）
export async function GET() {
  ensureSeed();
  // 惰性心跳：超过 10 分钟没探活就后台刷新（不阻塞本次响应）
  void heartbeatPeers().catch(() => {});
  // 公开摘要：本节点在售清单（登记方拉走的快照，承诺随行）
  const db = getDb();
  const listings = db
    .prepare(
      `SELECT l.id AS ref, l.name, l.category, l.guarantee_text AS guarantee,
              i.id AS item_id, i.name AS item_name, i.ref_price AS refPrice, i.base_price AS basePrice, i.unit
       FROM listings l JOIN items i ON i.listing_id = l.id
       WHERE l.active = 1 AND i.active = 1 LIMIT 20`
    )
    .all() as {
    ref: number;
    name: string;
    category: string;
    guarantee: string;
    item_id: number;
    item_name: string;
    refPrice: number;
    basePrice: number;
    unit: string;
  }[];
  return NextResponse.json({
    protocol: A2A_PROTOCOL,
    node: myNodeId(),
    listings: listings.map((l) => ({ ...l })),
    peers: peersQuery().map((r) => ({ ...r, summary: JSON.parse(r.summary) })),
  });
}

export async function POST(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as { url?: string };
  const result = await registerPeer(String(body.url ?? ""), "manual");
  if (!result.ok) return NextResponse.json({ error: result.note }, { status: 400 });
  return NextResponse.json({
    ok: true,
    verified: result.verified,
    gossip: result.gossip ?? 0,
    note: result.note,
  });
}
