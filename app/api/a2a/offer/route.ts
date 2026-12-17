import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { directPrice } from "@/lib/law";
import { A2A_PROTOCOL, myNodeId, type A2AEnvelope, type A2AResponse } from "@/lib/a2a";
import { createEscrow } from "@/lib/pay";

// AgentB 公开端口：对方节点的买家 Agent 在此与本节点的卖家 Agent 谈判。
// 双协议并存：
//  · 官方 A2A JSON-RPC（message/send，/.well-known/agent-card.json 发现本端口）
//  · 私有 a2a/0.2 信封（向后兼容，registry 登记的老节点继续可用）
// x402 支付轨道：谈成后回 HTTP 402 Payment Required，买家 Agent 调 /api/a2a/pay 结算。
// 底价红线跨节点同样代码级锁死（宪法3/5）。

interface JsonRpcReq {
  jsonrpc: "2.0";
  id?: number | string;
  method: string;
  params?: {
    message?: { role?: string; parts?: { kind?: string; text?: string }[] };
    text?: string;
  };
}

function rpcResult(id: JsonRpcReq["id"], result: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id, result });
}
function rpcError(id: JsonRpcReq["id"], code: number, message: string) {
  return NextResponse.json({ jsonrpc: "2.0", id, error: { code, message } });
}

export async function POST(request: Request) {
  let body: A2AEnvelope | JsonRpcReq;
  try {
    body = (await request.json()) as A2AEnvelope | JsonRpcReq;
  } catch {
    return NextResponse.json({ protocol: A2A_PROTOCOL, ok: false, node: myNodeId(), reason: "请求体不是合法 JSON" });
  }

  // ─────────── 官方 A2A JSON-RPC 分支 ───────────
  if ("jsonrpc" in body && (body as JsonRpcReq).jsonrpc === "2.0") {
    const req = body as JsonRpcReq;
    if (req.method !== "message/send") {
      return rpcError(req.id, -32601, `方法不支持：${req.method}`);
    }
    const text =
      req.params?.message?.parts?.map((p) => p.text ?? "").join(" ") ||
      req.params?.text ||
      "";
    if (!text) return rpcError(req.id, -32602, "message.parts 里没有文本");

    const db = getDb();
    const items = db
      .prepare(
        `SELECT i.id, i.name, i.ref_price, i.base_price, i.unit, l.id AS listing_id, l.name AS listing_name, l.guarantee_text
         FROM items i JOIN listings l ON l.id = i.listing_id
         WHERE i.active = 1 AND l.active = 1 ORDER BY i.ref_price ASC`
      )
      .all() as { id: number; name: string; ref_price: number; base_price: number; unit: string; listing_id: number; listing_name: string; guarantee_text: string }[];
    const item = items.find((i) => text.includes(i.name)) ?? items.find((i) => text.includes(i.name.slice(0, 2)));
    if (!item) {
      return rpcResult(req.id, {
        message: {
          role: "agent",
          parts: [{ kind: "text", text: `本节点在售：${items.map((i) => `${i.name} ¥${i.ref_price}`).join("、")}。你说的货没有——我不假装有。` }],
          messageId: `m_${Date.now()}`,
        },
      });
    }

    const dp = directPrice(item.ref_price, 0.1, item.base_price);
    const budget = Number(text.match(/(?:预算|出价|价格?)[^0-9]*(\d+)/)?.[1] ?? 0);
    const accepted = /接受|成交|支付|付款|确认/.test(text);

    if (!accepted) {
      // 报价阶段：亮锚价与直订价，底价红线不外泄数值（只说规则）
      return rpcResult(req.id, {
        message: {
          role: "agent",
          parts: [
            {
              kind: "text",
              text: `「${item.name}」锚价 ¥${item.ref_price}，直订 ¥${dp}/${item.unit}，承诺：${item.guarantee_text}。低于底价我无权答应——直接说「接受」即成交。`,
            },
          ],
          messageId: `m_${Date.now()}`,
        },
      });
    }

    const price = budget > 0 ? Math.max(budget, item.base_price) : dp;
    if (price < item.base_price) {
      return rpcResult(req.id, {
        message: {
          role: "agent",
          parts: [{ kind: "text", text: `出价低于我的授权底价，这单我谈不了——不是不想，是无权。` }],
          messageId: `m_${Date.now()}`,
        },
      });
    }

    // 成交：落单 → x402 支付轨道（HTTP 402 Payment Required）
    const qty = Math.max(1, Number(text.match(/(\d+)\s*(件|个|晚|张|份|间)/)?.[1] ?? 1));
    const date = text.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const info = db
      .prepare(
        `INSERT INTO orders (listing_id, item_id, item_name, qty, unit, service_date, ref_price, price, status, auto_pay, source, peer_ref, listing_name, guarantee)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 0, 'a2a', '', ?, ?)`
      )
      .run(item.listing_id, item.id, item.name, qty, item.unit, date, item.ref_price, price, item.listing_name, item.guarantee_text);
    const orderId = Number(info.lastInsertRowid);
    const total = Math.round(price * qty * 100) / 100;
    createEscrow(orderId, total); // payments 状态 created，等 x402 结算

    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          message: {
            role: "agent",
            parts: [{ kind: "text", text: `成交：${item.name} ×${qty} = ¥${total}（托管待结算）。` }],
            messageId: `m_${Date.now()}`,
            "x-market-order": orderId,
          },
        },
      },
      {
        status: 402, // x402：先付钱再入账
        headers: { "Payment-Required": "true" },
      }
    );
  }

  // ─────────── 私有 a2a/0.2 信封分支（原语义不变）───────────
  const env = body as A2AEnvelope;
  if (env.protocol !== A2A_PROTOCOL) {
    return NextResponse.json({ protocol: A2A_PROTOCOL, ok: false, node: myNodeId(), reason: "协议版本不匹配" });
  }
  if (!env.listing_ref || !env.max_price || !env.service_date) {
    return NextResponse.json({ protocol: A2A_PROTOCOL, ok: false, node: myNodeId(), reason: "缺少 listing_ref / max_price / service_date" });
  }

  const db = getDb();
  const listing = db
    .prepare("SELECT * FROM listings WHERE id = ? AND active = 1")
    .get(Number(env.listing_ref)) as
    | { id: number; owner_id: number; name: string; category: string; guarantee_text: string }
    | undefined;
  if (!listing) {
    return NextResponse.json({ protocol: A2A_PROTOCOL, ok: false, node: myNodeId(), reason: "本节点没有该在售出售物" });
  }
  const items = db
    .prepare("SELECT * FROM items WHERE listing_id = ? AND active = 1 ORDER BY ref_price ASC")
    .all(listing.id) as { id: number; name: string; ref_price: number; base_price: number; unit: string }[];
  if (items.length === 0) {
    return NextResponse.json({ protocol: A2A_PROTOCOL, ok: false, node: myNodeId(), reason: "该出售物暂无在售出售项" });
  }
  const item =
    items.find((i) => env.intent.includes(i.name.slice(0, 2))) ?? items[0];

  const dp = directPrice(item.ref_price, 0.10, item.base_price);
  if (env.max_price < item.base_price) {
    return NextResponse.json({
      protocol: A2A_PROTOCOL,
      ok: false,
      node: myNodeId(),
      reason: `低于卖家 Agent 授权底价 ¥${item.base_price}`,
    });
  }
  const price = env.max_price >= dp ? dp : env.max_price;

  const info = db
    .prepare(
      `INSERT INTO orders (listing_id, item_id, item_name, qty, unit, service_date, ref_price, price, status, auto_pay, source, peer_ref, listing_name, guarantee)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, 'a2a', '', ?, ?)`
    )
    .run(
      listing.id,
      item.id,
      item.name,
      Math.max(1, Number(env.qty) || 1),
      item.unit,
      env.service_date,
      item.ref_price,
      price,
      env.auto_pay ? 1 : 0,
      listing.name,
      listing.guarantee_text
    );
  const resp: A2AResponse = {
    protocol: A2A_PROTOCOL,
    ok: true,
    node: myNodeId(),
    price,
    ref_price: item.ref_price,
    order_ref: Number(info.lastInsertRowid),
    guarantee: listing.guarantee_text,
  };
  return NextResponse.json(resp);
}
