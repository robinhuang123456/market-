// ══════ 意图识别（共享）：正则兜底 ══════
// 模型路由不可用时的保底（前端/服务端共用）；宪法红线校验不在这里，各管道内部自己守。

export type Hat = "buy" | "sell" | "both" | "none";

export function detectHat(text: string): Hat {
  const sell = /卖|上架|开铺|出售|上新品|挂出去/.test(text);
  const buy = /帮我买|替我买|帮我订|想买|来一份|订一个|预算/.test(text);
  if (sell && buy) return "both";
  if (sell) return "sell";
  if (buy) return "buy";
  return "none";
}
