// ============ a2a/0.2 协议：点对点网络的节点握手 ============
import { getDb, getSetting, setSetting } from "./db";

// 拓扑：主人A ↔ AgentA（本节点）↔ [HTTP] ↔ AgentB（对方节点）↔ 主人B
// 信任锚：资金托管。v0.2 新增：节点登记/查询（registry）+ 信誉随行字段
export const A2A_PROTOCOL = "a2a/0.2";

export interface A2AEnvelope {
  protocol: typeof A2A_PROTOCOL;
  from_node: string; // 发起方节点 ID
  listing_ref: string; // 对方节点上的出售物编号
  intent: string; // 采购描述
  service_date: string;
  qty: number;
  max_price: number; // 买家 Agent 授权上限（每单位）
  buyer_credit?: number; // 信誉随行（v0.2）
  auto_pay?: boolean; // 自动支付授权
}

export interface A2AResponse {
  protocol: typeof A2A_PROTOCOL;
  ok: boolean;
  node: string;
  price?: number;
  ref_price?: number;
  order_ref?: number;
  guarantee?: string; // 承诺随商品卡跨节点随行（宪法3）
  reason?: string;
}

export function myNodeId(): string {
  let id = getSetting("node_id");
  if (!id) {
    id = `node_${Math.random().toString(36).slice(2, 8)}`;
    setSetting("node_id", id);
  }
  return id;
}

// ══════ Agent Card（官方 A2A 发现标准）：外部 Agent 按此发现本节点 ══════
// 与 a2a/0.2 私有协议并存：skills 列在售出售物，x-market 带私有端口地址
export function agentCard(): Record<string, unknown> {
  const db = getDb();
  const listings = db
    .prepare("SELECT id, name, category, guarantee_text FROM listings WHERE active = 1 ORDER BY id")
    .all() as { id: number; name: string; category: string; guarantee_text: string }[];
  const base = (
    process.env.MARKET_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3200}`
  ).replace(/\/$/, "");
  return {
    protocolVersion: "0.3.0",
    name: `自由市场节点 ${myNodeId()}`,
    description:
      "点对点交易节点（宪法：费率≤2.9% · 底价红线 · 资金托管 · 越权必批 · 24h 申诉窗）",
    url: base,
    version: "2.0.0",
    capabilities: { streaming: false, stateTransitionHistory: false },
    defaultInputModes: ["text"],
    defaultOutputModes: ["text"],
    skills: listings.map((l) => ({
      id: `listing-${l.id}`,
      name: l.name,
      description: l.guarantee_text || "在售出售物",
      tags: [l.category === "hotel" ? "hotel" : "general"],
    })),
    "x-market": {
      protocol: A2A_PROTOCOL,
      offer: "/api/a2a/offer",
      registry: "/api/a2a/registry",
      mcp: "/api/mcp",
      pay: "/api/a2a/pay",
      ap2: "mandates attached to approvals",
    },
  };
}

export async function remoteOffer(url: string, env: A2AEnvelope): Promise<A2AResponse> {
  const base = url.trim().replace(/\/$/, "");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`${base}/api/a2a/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(env),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`对方节点返回 ${res.status}`);
    const data = (await res.json()) as A2AResponse;
    if (data.protocol !== A2A_PROTOCOL) throw new Error("协议版本不匹配");
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- 节点自动发现：验真收录 + 邻居传染 + 惰性心跳 ----------
// 索引而已，规则与资金永不经过它（宪法：不掉进中心化目录的老坑）。
// 验真：必须能拉到官方 agent-card（protocolVersion 字段）才算真 A2A 节点——垃圾地址不收录。

function selfUrl(): string {
  return (process.env.MARKET_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3200}`).replace(/\/$/, "");
}

export interface PeerRow {
  url: string;
  node_id: string;
  summary: string;
  source: string;
  status: string;
  last_seen: number;
  added_at: number;
}

export function peersQuery(): PeerRow[] {
  return getDb()
    .prepare("SELECT url, node_id, summary, source, status, last_seen, added_at FROM peers ORDER BY last_seen DESC LIMIT 50")
    .all() as unknown as PeerRow[];
}

interface PeerSummary {
  reachable: boolean;
  node?: string;
  name?: string;
  listings?: unknown[];
  peerUrls?: string[];
}

function peerUpsert(url: string, summary: PeerSummary, source: string, status: string, nodeId = "") {
  getDb()
    .prepare(
      `INSERT INTO peers (url, node_id, summary, source, status, last_seen, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET node_id = excluded.node_id, summary = excluded.summary,
         status = excluded.status, last_seen = excluded.last_seen`
    )
    .run(url, nodeId, JSON.stringify(summary), source, status, Date.now(), Date.now());
}

// 探一个节点：官方名片验真 + 公开摘要。名片拉不到 → 未验真（不可信，只标 offline）
async function probeNode(url: string): Promise<{ verified: boolean; summary: PeerSummary; nodeId: string }> {
  const base = url.trim().replace(/\/$/, "");
  try {
    const card = await fetch(`${base}/.well-known/agent-card.json`, { signal: AbortSignal.timeout(6000) });
    if (!card.ok) return { verified: false, summary: { reachable: false }, nodeId: "" };
    const c = (await card.json()) as { protocolVersion?: string; name?: string };
    if (!c.protocolVersion) return { verified: false, summary: { reachable: false }, nodeId: "" };
    // 验真通过 → 拉公开摘要（在售快照 + 对方的 peers，供传染发现）
    try {
      const res = await fetch(`${base}/api/a2a/registry`, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const data = (await res.json()) as { node?: string; listings?: unknown[]; peers?: { url?: string }[] };
        return {
          verified: true,
          nodeId: data.node ?? "",
          summary: {
            reachable: true,
            node: data.node,
            name: c.name,
            listings: (data.listings ?? []).slice(0, 20),
            peerUrls: (data.peers ?? []).map((p) => String(p.url ?? "")).filter(Boolean),
          },
        };
      }
    } catch {
      /* 名片在但摘要挂了：诚实标注 */
    }
    return { verified: true, nodeId: "", summary: { reachable: false, name: c.name } };
  } catch {
    return { verified: false, summary: { reachable: false }, nodeId: "" };
  }
}

const GOSSIP_MAX = 5; // 传染一跳最多收 5 个邻居（防止一张表被爬爆）

// 登记 + 邻居传染：登记 A 时，A 认识且我们不知道的节点也验真收录一层
export async function registerPeer(url: string, source: string): Promise<{ ok: boolean; verified?: boolean; gossip?: number; note?: string }> {
  const norm = url.trim().replace(/\/$/, "");
  if (!/^https?:\/\//.test(norm)) return { ok: false, note: "需要 http(s) 节点地址" };
  const probe = await probeNode(norm);
  if (!probe.verified && !probe.summary.reachable) {
    // 拉不到名片也不硬拒：按主人明说先记下，标 offline（诚实——不假装它在线）
    peerUpsert(norm, probe.summary, source, "offline");
    return { ok: true, verified: false, note: "节点登记了，但现在联系不上（没拉到 A2A 名片）——标了离线，不假装它在线。" };
  }
  peerUpsert(norm, probe.summary, source, probe.summary.reachable ? "online" : "offline", probe.nodeId);

  // 邻居传染（一跳）：对方 peers 里我们不认识的真实节点
  let gossip = 0;
  const peerUrls = ((probe.summary as { peerUrls?: string[] }).peerUrls ?? []).slice(0, GOSSIP_MAX);
  const mine = selfUrl();
  for (const u of peerUrls) {
    const nu = u.trim().replace(/\/$/, "");
    if (!/^https?:\/\//.test(nu) || nu === mine || nu === norm) continue;
    if (getDb().prepare("SELECT 1 FROM peers WHERE url = ?").get(nu)) continue;
    const p2 = await probeNode(nu);
    if (p2.verified) {
      peerUpsert(nu, p2.summary, "gossip", p2.summary.reachable ? "online" : "offline", p2.nodeId);
      gossip++;
    }
  }
  return { ok: true, verified: probe.verified, gossip };
}

// 惰性心跳：距上次探活超过 10 分钟才真跑（fire-and-forget，不阻塞请求）；
// force=true（主人点了「立即巡网」）跳过惰性门——主人问就得给新鲜答案，不给陈年状态
export async function heartbeatPeers(force = false): Promise<void> {
  const last = Number(getSetting("peers_last_probe") ?? 0);
  if (!force && Date.now() - last < 10 * 60 * 1000) return;
  setSetting("peers_last_probe", String(Date.now()));
  const rows = peersQuery();
  for (const r of rows) {
    const probe = await probeNode(r.url);
    peerUpsert(
      r.url,
      probe.summary,
      r.source,
      probe.summary.reachable ? "online" : "offline",
      probe.nodeId || r.node_id
    );
  }
}

// ══════ 自动发现：种子引导 + 周期心跳传染 ══════
// 仍是索引而非目录（宪法）：种子是主人给的入口，之后全靠节点间互相传染，没有中心注册表。

const DISCOVERY_INTERVAL = 10 * 60 * 1000; // 每 10 分钟一轮
const TICK_PROBE_MAX = 15; // 每轮探测上限——索引可以勤快，不准爬成中心目录

// 种子节点：主人给的入口地址（设置页配，多行/逗号分隔）
export function seedsOf(): string[] {
  return (getSetting("seed_peers") ?? "")
    .split(/[\s,;，；]+/)
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter((u) => /^https?:\/\//.test(u));
}

// 传染发现：从已知在线节点的公开摘要里拉它们认识的节点，验真收录（每轮有上限）
export async function gossipFromPeers(): Promise<string[]> {
  const mine = selfUrl();
  const rows = peersQuery().filter((r) => r.status === "online");
  const found: string[] = [];
  let probes = 0;
  for (const r of rows) {
    if (probes >= TICK_PROBE_MAX) break;
    let urls: string[] = [];
    try {
      const res = await fetch(`${r.url}/api/a2a/registry`, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const data = (await res.json()) as { peers?: { url?: string }[] };
        urls = (data.peers ?? []).map((p) => String(p.url ?? "")).filter(Boolean);
      }
    } catch {
      // 联系不上就是离线——诚实标注，不沿用陈年状态
      peerUpsert(r.url, { reachable: false }, r.source, "offline", r.node_id);
      continue;
    }
    for (const u of urls.slice(0, GOSSIP_MAX)) {
      if (probes >= TICK_PROBE_MAX) break;
      const nu = u.trim().replace(/\/$/, "");
      if (!/^https?:\/\//.test(nu) || nu === mine) continue;
      if (getDb().prepare("SELECT 1 FROM peers WHERE url = ?").get(nu)) continue;
      probes++;
      const p = await probeNode(nu);
      if (p.verified) {
        peerUpsert(nu, p.summary, "gossip", p.summary.reachable ? "online" : "offline", p.nodeId);
        found.push(nu);
      }
    }
  }
  return found;
}

export interface DiscoveryReport {
  ts: number;
  online: number;
  offline: number;
  newNodes: string[];
}

// 一轮自动发现：心跳刷活 + 传染收新 + 诚实记录（结果落 settings，设置页可查）
export async function discoveryTick(force = false): Promise<DiscoveryReport> {
  await heartbeatPeers(force);
  const newNodes = await gossipFromPeers();
  const rows = peersQuery();
  const online = rows.filter((r) => r.status === "online").length;
  const offline = rows.length - online;
  const report: DiscoveryReport = { ts: Date.now(), online, offline, newNodes };
  setSetting("discovery_last", JSON.stringify(report));
  return report;
}

let discoveryStarted = false;
// 启动引导：种子登记（各自带一跳传染）→ 立即巡一轮 → 挂周期定时器。进程级只跑一次。
export function bootstrapDiscovery(): void {
  if (discoveryStarted) return;
  discoveryStarted = true;
  void (async () => {
    for (const s of seedsOf()) {
      await registerPeer(s, "seed").catch(() => {});
    }
    await discoveryTick().catch(() => {});
  })();
  const timer = setInterval(() => {
    void discoveryTick().catch(() => {});
  }, DISCOVERY_INTERVAL);
  timer.unref?.(); // 定时器不阻止进程退出
}
