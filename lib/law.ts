// ============ 法典（宪法代码级）============
// 本站不是平台，是一份可复制给任何主人的"主体软件"。
// 每个主人部署一份实例 = 点对点网络的一个节点；规则对全网一致，任何一方无法单方面修改。

// 宪法总纲：AI 站在主人身后
export const LAW = {
  // 宪法2：不抽高佣金——协议成本封顶，全网一致，引擎内不可上调
  PROTOCOL_FEE_CAP: 0.029,
  PROTOCOL_FEE_DEFAULT: 0.019,
  // 宪法3：信任按成本卖——赔付承诺必填，没有承诺不能上架
  GUARANTEE_REQUIRED: true,
  // 宪法4/5：定价权归主人——直订让利默认 10%，底价红线代码级
  DIRECT_DISCOUNT_DEFAULT: 0.10,
  // 宪法：诈骗成本 > 诈骗收益——放款申诉窗（小时）
  SETTLEMENT_WINDOW_HOURS: 24,
  // 宪法：越权必批——Agent 不能决定的事才问主人（买卖两侧对称）
  ESCALATION_REQUIRED: true,
} as const;

// 直订价 = 平台锚价 × (1 − 让利)，永不低于底价（红线在 sellerDecide 代码级）
export function directPrice(refPrice: number, discount: number, basePrice: number): number {
  const dp = Math.round(refPrice * (1 - discount) * 100) / 100;
  return Math.max(dp, basePrice);
}

// 类目呈现词汇表：默认通用商品，酒店是可选呈现插件
export type Category = "general" | "hotel";
export function catOf(c?: string | null): Category {
  return c === "hotel" ? "hotel" : "general";
}
export function qtyLabel(cat: Category, qty: number, unit: string): string {
  return cat === "hotel" ? `${qty} 晚` : `共 ${qty} ${unit || "件"}`;
}
export function fulfillVerb(cat: Category): string {
  return cat === "hotel" ? "入住" : "履约";
}
