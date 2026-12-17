import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { directPrice } from "@/lib/law";
import { myNodeId } from "@/lib/a2a";

// ══════ MCP server（Model Context Protocol，Streamable HTTP / JSON-RPC）══════
// 外部 Agent（Claude、Gemini…）可以直接连进来搜货、看商品、出价。
//  · tools/search_listings  —— 搜索在售（只读，公开）
//  · tools/get_item         —— 商品详情（锚价/直订价/承诺）
//  · tools/negotiate        —— 报价谈判（只报价不落单；落单走 a2a/offer + x402）
const PROTOCOL = "2025-06-18";

function rpc(id: unknown, result: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id, result });
}
function rpcErr(id: unknown, code: number, message: string) {
  return NextResponse.json({ jsonrpc: "2.0", id, error: { code, message } });
}
function text(s: string) {
  return { content: [{ type: "text", text: s }], isError: false };
}

function searchListings(query: string): string {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT i.id, i.name, i.ref_price, i.base_price, i.unit, l.name AS listing_name, l.category, l.guarantee_text
       FROM items i JOIN listings l ON l.id = i.listing_id
       WHERE i.active = 1 AND l.active = 1 ORDER BY i.ref_price ASC`
    )
    .all() as { id: number; name: string; ref_price: number; base_price: number; unit: string; listing_name: string; category: string; guarantee_text: string }[];
  const hit = query
    ? rows.filter(
        (r) =>
          r.name.includes(query) ||
          r.listing_name.includes(query) ||
          (query === "hotel" ? r.category === "hotel" : false)
      )
    : rows;
  const shown = hit.length ? hit : rows; // 空结果时坦白 + 给全量参考
  const head = hit.length ? `命中 ${hit.length} 个在售项：` : `没有命中「${query}」——本节点全量在售如下（我不假装有货）：`;
  return (
    head +
    "\n" +
    shown
      .map(
        (r) =>
          `#${r.id} ${r.name}（${r.listing_name}）锚价¥${r.ref_price} 直订¥${directPrice(r.ref_price, 0.1, r.base_price)}/${r.unit} 承诺:${r.guarantee_text || "无"}`
      )
      .join("\n")
  );
}

function getItem(id: number): string {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT i.*, l.name AS listing_name, l.guarantee_text, l.category
       FROM items i JOIN listings l ON l.id = i.listing_id WHERE i.id = ? AND i.active = 1`
    )
    .get(id) as { name: string; ref_price: number; base_price: number; unit: string; listing_name: string; guarantee_text: string; category: string } | undefined;
  if (!r) return `没有 #${id} 这个在售项。`;
  const dp = directPrice(r.ref_price, 0.1, r.base_price);
  return `商品：${r.name}（${r.listing_name}，${r.category === "hotel" ? "酒店" : "通用"}）\n锚价 ¥${r.ref_price} · 直订 ¥${dp}/${r.unit} · 承诺：${r.guarantee_text || "无"}\n规则：低于底价卖家 Agent 无权答应（底价数值不外泄）`;
}

function negotiate(itemRef: string, offer: number): string {
  const db = getDb();
  const id = Number(itemRef);
  const r = db.prepare("SELECT name, ref_price, base_price, unit FROM items WHERE id = ? AND active = 1").get(id) as
    | { name: string; ref_price: number; base_price: number; unit: string }
    | undefined;
  if (!r) return `没有 #${itemRef} 这个在售项。`;
  const dp = directPrice(r.ref_price, 0.1, r.base_price);
  if (offer < r.base_price) {
    return `出价 ¥${offer} 低于「${r.name}」的授权底价——我无权答应（红线数值保密）。锚价 ¥${r.ref_price}。`;
  }
  const price = offer >= dp ? dp : offer;
  return `接受 ¥${price}/${r.unit}（${offer >= dp ? "直订价" : "让到你出的价"}）。要成交请按 x402 轨道 POST /api/a2a/offer（JSON-RPC message/send，文本含「接受」）→ 收 HTTP 402 → POST /api/a2a/pay 结算。`;
}

export async function POST(request: Request) {
  let req: { jsonrpc: string; id?: unknown; method: string; params?: Record<string, unknown> };
  try {
    req = (await request.json()) as typeof req;
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", error: { code: -32700, message: "解析错误" } }, { status: 400 });
  }

  if (req.method === "initialize") {
    return rpc(req.id, {
      protocolVersion: PROTOCOL,
      capabilities: { tools: {} },
      serverInfo: { name: `market-node-${myNodeId()}`, version: "2.0.0" },
    });
  }
  if (req.method === "notifications/initialized" || req.method?.startsWith("notifications/")) {
    return new NextResponse(null, { status: 202 });
  }
  if (req.method === "tools/list") {
    return rpc(req.id, {
      tools: [
        {
          name: "search_listings",
          description: "搜索本节点在售商品（返回锚价与直订价；不含底价）",
          inputSchema: { type: "object", properties: { query: { type: "string", description: "商品名/店铺名/hotel" } }, required: [] },
        },
        {
          name: "get_item",
          description: "查看在售项详情（承诺、直订价）",
          inputSchema: { type: "object", properties: { item_id: { type: "number" } }, required: ["item_id"] },
        },
        {
          name: "negotiate",
          description: "对某在售项出价，返回接受/拒绝（宪法：低于底价自动拒绝）",
          inputSchema: {
            type: "object",
            properties: { item_id: { type: "string" }, offer: { type: "number", description: "出价（元）" } },
            required: ["item_id", "offer"],
          },
        },
      ],
    });
  }
  if (req.method === "tools/call") {
    const name = req.params?.name as string;
    const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
    try {
      if (name === "search_listings") return rpc(req.id, text(searchListings(String(args.query ?? ""))));
      if (name === "get_item") return rpc(req.id, text(getItem(Number(args.item_id))));
      if (name === "negotiate") return rpc(req.id, text(negotiate(String(args.item_id ?? ""), Number(args.offer ?? 0))));
      return rpcErr(req.id, -32602, `未知工具：${name}`);
    } catch (e) {
      return rpc(req.id, { content: [{ type: "text", text: `工具出错：${e instanceof Error ? e.message : "未知"}` }], isError: true });
    }
  }
  return rpcErr(req.id, -32601, `方法不支持：${req.method}`);
}

export async function GET() {
  return NextResponse.json({
    server: `market-node-${myNodeId()}`,
    transport: "streamable-http",
    endpoint: "/api/mcp",
    hint: "JSON-RPC 2.0：initialize → tools/list → tools/call",
  });
}
