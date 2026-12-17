import { NextResponse } from "next/server";
import { getDb, getSetting, setSetting, ensureSeed } from "@/lib/db";
import { currentUser, hashPassword } from "@/lib/auth";
import { registerPeer, peersQuery, myNodeId, seedsOf, discoveryTick, type DiscoveryReport } from "@/lib/a2a";

// 设置：LLM 接入（可选）/ 主人画像 / 改密码 / 对等节点登记
export async function GET(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const row = getDb().prepare("SELECT persona FROM users WHERE id = ?").get(user.id) as { persona: string } | undefined;
  let persona: unknown = {};
  try {
    persona = JSON.parse(row?.persona ?? "{}");
  } catch {
    /* 空 */
  }
  let discovery: DiscoveryReport | null = null;
  try {
    discovery = JSON.parse(getSetting("discovery_last") ?? "null") as DiscoveryReport | null;
  } catch {
    /* 无报告：自动发现还没跑过首轮 */
  }
  return NextResponse.json({
    node_id: myNodeId(),
    llm_base_url: getSetting("llm_base_url"),
    llm_model: getSetting("llm_model"),
    has_key: Boolean(getSetting("llm_api_key")),
    alipay_app_id: getSetting("alipay_app_id"),
    alipay_gateway: getSetting("alipay_gateway"),
    alipay_ready: Boolean(getSetting("alipay_app_id") && getSetting("alipay_private_key") && getSetting("alipay_public_key")),
    tavily_ready: Boolean(getSetting("tavily_api_key")),
    kdniao_ready: Boolean(getSetting("kdniao_api_key") && getSetting("kdniao_ebusiness_id")),
    persona,
    seeds: seedsOf(),
    discovery,
    peers: peersQuery().map((r) => {
      let s: { reachable?: boolean } = {};
      try {
        s = JSON.parse(r.summary);
      } catch {
        /* 忽略 */
      }
      return { node_id: r.node_id, url: r.url, reachable: s.reachable, status: r.status, source: r.source };
    }),
  });
}

export async function POST(request: Request) {
  ensureSeed();
  const user = currentUser(request);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = (await request.json()) as {
    llm_base_url?: string;
    llm_model?: string;
    llm_api_key?: string;
    persona?: { budget_band?: string; prefer?: string; avoid?: string; habit?: string };
    newPassword?: string;
    registerUrl?: string;
    seeds?: string;
    discoverNow?: boolean;
    alipay_app_id?: string;
    alipay_gateway?: string;
    alipay_private_key?: string;
    alipay_public_key?: string;
    alipay_seller_id?: string;
    alipay_notify_url?: string;
    tavily_api_key?: string;
    kdniao_api_key?: string;
    kdniao_ebusiness_id?: string;
  };

  if (typeof body.llm_base_url === "string") setSetting("llm_base_url", body.llm_base_url.trim());
  if (typeof body.llm_model === "string") setSetting("llm_model", body.llm_model.trim());
  if (body.llm_api_key) setSetting("llm_api_key", body.llm_api_key.trim());

  // 支付宝真钱通道：密钥留空不覆盖（同 LLM Key 的规矩）
  if (typeof body.alipay_app_id === "string") setSetting("alipay_app_id", body.alipay_app_id.trim());
  if (typeof body.alipay_gateway === "string") setSetting("alipay_gateway", body.alipay_gateway.trim());
  if (body.alipay_private_key) setSetting("alipay_private_key", body.alipay_private_key.trim());
  if (body.alipay_public_key) setSetting("alipay_public_key", body.alipay_public_key.trim());
  if (typeof body.alipay_seller_id === "string") setSetting("alipay_seller_id", body.alipay_seller_id.trim());
  if (typeof body.alipay_notify_url === "string") setSetting("alipay_notify_url", body.alipay_notify_url.trim());

  // 行情 / 物流外接服务：Key 留空不覆盖（同 LLM Key 的规矩）
  if (body.tavily_api_key) setSetting("tavily_api_key", body.tavily_api_key.trim());
  if (body.kdniao_api_key) setSetting("kdniao_api_key", body.kdniao_api_key.trim());
  if (typeof body.kdniao_ebusiness_id === "string") setSetting("kdniao_ebusiness_id", body.kdniao_ebusiness_id.trim());

  if (body.persona) {
    getDb()
      .prepare("UPDATE users SET persona = ? WHERE id = ?")
      .run(JSON.stringify(body.persona), user.id);
  }

  if (body.newPassword) {
    if (body.newPassword.length < 6) return NextResponse.json({ error: "密码至少 6 位" });
    getDb().prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(body.newPassword), user.id);
    return NextResponse.json({ ok: true, note: "密码已改，下次登录生效" });
  }

  if (body.registerUrl) {
    const result = await registerPeer(String(body.registerUrl), "manual");
    if (!result.ok) return NextResponse.json({ error: result.note }, { status: 400 });
    return NextResponse.json({ ok: true, verified: result.verified, gossip: result.gossip ?? 0, note: result.note });
  }

  // 种子节点：主人给的入网入口（自动发现从这里开始传染）；存下后立即登记并巡一轮，不等下一轮
  if (typeof body.seeds === "string") {
    setSetting("seed_peers", body.seeds.trim());
    for (const s of seedsOf()) {
      await registerPeer(s, "seed").catch(() => {});
    }
    await discoveryTick().catch(() => {});
  }
  if (body.discoverNow) {
    const report = await discoveryTick(true); // 主人主动问 → 强制新鲜心跳，不给陈年状态
    return NextResponse.json({
      ok: true,
      discovery: report,
      note: report.newNodes.length
        ? `巡网完成：在线 ${report.online}，离线 ${report.offline}，新发现 ${report.newNodes.length} 个节点（${report.newNodes.join("、")}）`
        : `巡网完成：在线 ${report.online}，离线 ${report.offline}，这轮没有新节点——不编数量`,
    });
  }

  return NextResponse.json({ ok: true });
}
