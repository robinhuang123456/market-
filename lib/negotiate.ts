import { getDb, LAW, creditAdjust } from "./db";
import { directPrice, type Category } from "./law";
import { remoteOffer, myNodeId, A2A_PROTOCOL, type A2AResponse } from "./a2a";
import { makeMandate } from "./ap2";
import type { MatchResult } from "./match";

// ============ 谈判引擎（宪法3/5：底价红线代码级，LLM 也无法击穿）============
// 简单的自动成交；越权 → 问主人（卖家侧：底价审批；买家侧：审批卡）

export interface DealResult {
  ok: boolean;
  summary: string;
  orderId?: number;
  pending?: boolean;
}

interface Deal {
  itemId: number;
  itemName: string;
  price: number;
  qty: number;
  unit: string;
  category: Category;
}

function sellerDecide(refPrice: number, basePrice: number, discount: number, offer: number) {
  const dp = directPrice(refPrice, discount, basePrice);
  if (offer >= dp) return { accept: true, price: dp, escalate: false };
  if (offer >= basePrice) return { accept: true, price: offer, escalate: false }; // 权限内自主让价
  return { accept: false, price: dp, escalate: true }; // 低于底价 → 问店主
}

function createLocalOrder(
  listingId: number,
  itemId: number,
  buyerUserId: number,
  deal: Deal,
  serviceDate: string,
  refPrice: number,
  source: string,
  peerRef: string,
  autoPay: boolean,
  listingName: string,
  guarantee: string
): number {
  const info = getDb()
    .prepare(
      `INSERT INTO orders (buyer_user_id, listing_id, item_id, item_name, qty, unit, service_date, ref_price, price, status, auto_pay, source, peer_ref, listing_name, guarantee)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?)`
    )
    .run(buyerUserId, listingId, itemId, deal.itemName, deal.qty, deal.unit, serviceDate, refPrice, deal.price, autoPay ? 1 : 0, source, peerRef, listingName, guarantee);
  return Number(info.lastInsertRowid);
}

// 本节点谈判（listing/item 已知）
export function negotiateLocal(
  listingId: number,
  item: { id: number; name: string; ref_price: number; base_price: number; unit: string },
  listingCategory: string,
  guaranteeText: string,
  buyerUserId: number,
  intent: string,
  maxPrice: number,
  qty: number,
  serviceDate: string,
  autoPay: boolean
): DealResult {
  const s = sellerDecide(item.ref_price, item.base_price, LAW.DIRECT_DISCOUNT_DEFAULT, maxPrice);
  if (s.escalate) {
    // 卖家侧越权：升级店主审批。payload 带全成交要素——店主同意后代码自动成交，Agent 不碰钱
    const db = getDb();
    const owner = db.prepare("SELECT owner_id, name FROM listings WHERE id = ?").get(listingId) as
      | { owner_id: number; name: string };
    db.prepare(
      "INSERT INTO approvals (id, side, user_id, title, detail, payload, ts) VALUES (?, 'seller', ?, ?, ?, ?, ?)"
    ).run(
      `floor_${listingId}_${item.id}_${Date.now()}`,
      owner.owner_id,
      `客人 Agent 出价 ¥${maxPrice}（低于底价 ¥${item.base_price}）——${item.name}`,
      `意图：${intent}`,
      JSON.stringify({
        listingId,
        itemId: item.id,
        itemName: item.name,
        listingName: owner.name,
        guarantee: guaranteeText,
        offer: maxPrice,
        refPrice: item.ref_price,
        qty,
        unit: item.unit,
        category: listingCategory === "hotel" ? "hotel" : "general",
        serviceDate,
        buyerUserId,
        autoPay,
        intent,
        // AP2 mandate：店主授权凭证（批准=签名生效；resolve 时校验）
        ...(() => {
          const m = makeMandate(`user_${owner.owner_id}`, { item: item.name, max_price: maxPrice, qty });
          return { mandate: m.mandate, sig: m.sig };
        })(),
      }),
      Date.now()
    );
    return {
      ok: false,
      pending: true,
      summary: `出价低于底价 ¥${item.base_price}，卖家 Agent 无权答应——已升级给店主审批，同意则自动成交。`,
    };
  }
  const deal: Deal = {
    itemId: item.id,
    itemName: item.name,
    price: s.price,
    qty,
    unit: item.unit,
    category: listingCategory === "hotel" ? "hotel" : "general",
  };
  const ln = getDb().prepare("SELECT name, guarantee_text FROM listings WHERE id = ?").get(listingId) as
    | { name: string; guarantee_text: string }
    | undefined;
  const orderId = createLocalOrder(listingId, item.id, buyerUserId, deal, serviceDate, item.ref_price, "local", "", autoPay, ln?.name ?? "", ln?.guarantee_text ?? guaranteeText);
  const save = Math.round((item.ref_price - s.price) * 100) / 100;
  creditAdjust(buyerUserId, 5, `成交 ${item.name}`);
  return {
    ok: true,
    orderId,
    summary: `成交：${item.name} ¥${s.price}/单位 × ${qty} ${deal.unit}（锚价 ¥${item.ref_price}，省 ¥${save}）${autoPay ? "，已按你的授权自动托管付款" : "，待你确认付款"}`,
  };
}

// 跨节点谈判（a2a/0.2 握手）
export async function negotiateRemote(
  match: MatchResult,
  buyerUserId: number,
  intent: string,
  maxPrice: number,
  qty: number,
  serviceDate: string,
  autoPay: boolean,
  buyerCredit: number
): Promise<DealResult> {
  try {
    const res = await remoteOffer(match.instance_url, {
      protocol: A2A_PROTOCOL,
      from_node: myNodeId(),
      listing_ref: match.remote_ref || String(match.listing_id),
      intent,
      service_date: serviceDate,
      qty,
      max_price: maxPrice,
      buyer_credit: buyerCredit,
      auto_pay: autoPay,
    });
    if (!res.ok || !res.price) {
      return { ok: false, summary: `对方节点 Agent 没有成交：${res.reason ?? "未成交"}。我不会假装成功。` };
    }
    const deal: Deal = {
      itemId: match.item_id,
      itemName: match.item_name,
      price: res.price,
      qty,
      unit: match.unit,
      category: match.category === "hotel" ? "hotel" : "general",
    };
    const orderId = createLocalOrder(match.listing_id, match.item_id, buyerUserId, deal, serviceDate, res.ref_price ?? match.ref_price, "a2a", String(res.order_ref ?? ""), autoPay, match.listing_name, res.guarantee ?? match.guarantee_text);
    creditAdjust(buyerUserId, 5, `跨节点成交 ${match.item_name}`);
    return {
      ok: true,
      orderId,
      summary: `跨节点成交：两个独立部署的 Agent 通过 ${A2A_PROTOCOL} 谈定 ¥${res.price}/单位 × ${qty} ${match.unit}（对方订单 ref ${res.order_ref}，资金走托管）${autoPay ? "，已按你的授权自动托管付款" : ""}`,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, summary: `对方节点不可达（${match.instance_url}）：${msg}。我不会假装能买。` };
  }
}

export type { A2AResponse };
