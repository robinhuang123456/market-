// 承运商物流（快递鸟 kdniao 即时查询）：可选接入。没 Key 诚实降级回手动登记。
// 注册：https://www.kdniao.com 免费版在途监控 500 次/天，注册送 1000 次；免费版覆盖申通/圆通/百世/极兔。
import crypto from "node:crypto";
import { getSetting } from "./db";

// 常见承运商中文名 → 快递鸟编码（免费版只认编码）
const CARRIER_CODES: Record<string, string> = {
  申通: "STO",
  圆通: "YTO",
  中通: "ZTO",
  韵达: "YD",
  极兔: "JT",
  百世: "HTKY",
  顺丰: "SF",
  EMS: "EMS",
  ems: "EMS",
  德邦: "DEBANG",
  京东: "JD",
  邮政: "YZPY",
};

export function carrierReady() {
  return Boolean(getSetting("kdniao_api_key") && getSetting("kdniao_ebusiness_id"));
}

// 官方签名：URL编码(Base64(md5(请求数据 + ApiKey)))，md5 为 32 位小写
function dataSign(data: string, apiKey: string) {
  const md5Hex = crypto.createHash("md5").update(data + apiKey, "utf8").digest("hex").toLowerCase();
  return encodeURIComponent(Buffer.from(md5Hex, "utf8").toString("base64"));
}

export interface TraceEvent {
  at: string;
  status: string;
  by?: string;
}

const STATE_TEXT: Record<string, string> = {
  "0": "无轨迹",
  "1": "已揽收",
  "2": "在途",
  "3": "已签收",
  "4": "问题件",
};

export async function queryCarrierTrace(
  carrier: string,
  trackingNo: string,
  customerName = ""
): Promise<{ ok: boolean; engine: "kdniao" | "none"; events: TraceEvent[]; status?: string; note: string }> {
  const no = trackingNo.trim();
  if (!no) return { ok: false, engine: "none", events: [], note: "没有运单号——查不了，也不编轨迹。" };
  const key = getSetting("kdniao_api_key");
  const ebid = getSetting("kdniao_ebusiness_id");
  if (!key || !ebid) {
    return {
      ok: false,
      engine: "none",
      events: [],
      note: "承运商官方查询没接上（需要快递鸟 EBusinessID + ApiKey，免费版 500 次/天，设置页填上即激活）。物流状态目前只来自主人/店家手动登记——我不编轨迹。",
    };
  }
  const code = CARRIER_CODES[carrier.trim()] || carrier.trim().toUpperCase() || "STO";
  // 顺丰/京东等要求 CustomerName（收/寄件人姓名或手机后四位），没传官方直接拒
  const reqData = JSON.stringify({
    OrderCode: "",
    ShipperCode: code,
    LogisticCode: no,
    ...(customerName.trim() ? { CustomerName: customerName.trim() } : {}),
  });
  const gateway = getSetting("kdniao_gateway") || "https://api.kdniao.com/api/dist";
  try {
    const form = new URLSearchParams({
      RequestType: "1002", // 即时查询（免费版）
      EBusinessID: ebid,
      RequestData: reqData,
      DataSign: dataSign(reqData, key),
      DataType: "2",
    });
    const res = await fetch(gateway, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const data = (await res.json()) as {
      Success?: boolean;
      Reason?: string;
      State?: string;
      Traces?: { AcceptTime: string; AcceptStation: string }[];
    };
    if (!data.Success) {
      return { ok: false, engine: "kdniao", events: [], note: `快递鸟说查不到（${data.Reason ?? "未知原因"}）——如实转告，不编。` };
    }
    const events = (data.Traces ?? []).map((t) => ({ at: t.AcceptTime, status: t.AcceptStation, by: "承运商官方轨迹" }));
    return {
      ok: true,
      engine: "kdniao",
      events,
      status: STATE_TEXT[data.State ?? ""] ?? "在途",
      note: "轨迹来自承运商官方查询（快递鸟），以实时为准。",
    };
  } catch (e) {
    return {
      ok: false,
      engine: "kdniao",
      events: [],
      note: `承运商查询这会儿没通（${e instanceof Error ? e.message : "网络异常"}）——不编轨迹。`,
    };
  }
}
