import { getSetting } from "./db";
import { AlipaySdk } from "alipay-sdk";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ============ 真钱通道：支付宝 AI 网页应用收款（alipay.trade.page.pay）============
// 宪法映射：钱走支付宝直连（平台无资金池）；验签通过的通知/查单才允许 markPaid——不假装成交。
// 配置来源（SDK 规则：原始密钥值直接进 SDK，禁止手动加 PEM 头尾/格式转换/换行调整）：
//   1. 设置页填了生产 Key（settings）→ 生产模式，网关 openapi.alipay.com
//   2. 项目根 .alipay-sandbox.json（官方沙箱标准文件，Node.js 用 appPrivatePkcsKey=PKCS#1）→ 沙箱模式
//   3. 都没有 → alipayReady() 为 false → simulate 兜底（诚实标注），全站照跑。

export interface AlipayConfig {
  mode: "production" | "sandbox";
  appId: string;
  privateKey: string;
  alipayPublicKey: string;
  gateway: string;
  sellerId: string;
}

let cached: { cfg: AlipayConfig; sdk: AlipaySdk } | null = null;

// 候选起点：环境变量指定 > 进程工作目录（向上搜索消除单层依赖）> 模块文件位置（打包后从 .next 走回项目根）
function sandboxSearchStarts(): string[] {
  const out: string[] = [];
  if (process.env.ALIPAY_SANDBOX_CONFIG) out.push(process.env.ALIPAY_SANDBOX_CONFIG);
  out.push(process.cwd());
  try {
    out.push(path.dirname(fileURLToPath(import.meta.url)));
  } catch {
    /* CJS 打包环境可能无 import.meta.url，忽略 */
  }
  return out;
}

const SANDBOX_CONFIG_FILE = [".alipay-sandbox", "json"].join(".");

function findSandboxFile(): string | null {
  for (const start of sandboxSearchStarts()) {
    let dir = start;
    for (let i = 0; i < 8; i++) {
      const f = path.join(dir, SANDBOX_CONFIG_FILE);
      try {
        if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
      } catch {
        /* 权限问题跳过该候选 */
      }
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return null;
}

function sandboxConfig(): AlipayConfig | null {
  const p = findSandboxFile();
  if (!p) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(p, "utf8")) as {
      appIds?: { appId?: string; appPrivatePkcsKey?: string; alipayPublicKey?: string }[];
    };
    const a = raw.appIds?.[0];
    if (!a?.appId || !a?.appPrivatePkcsKey || !a?.alipayPublicKey) return null;
    return {
      mode: "sandbox",
      appId: a.appId,
      privateKey: a.appPrivatePkcsKey, // Node.js 非 Java：PKCS#1 原始值，不加工
      alipayPublicKey: a.alipayPublicKey,
      gateway: "https://openapi-sandbox.dl.alipaydev.com/gateway.do",
      sellerId: "",
    };
  } catch {
    return null;
  }
}

function currentConfig(): AlipayConfig | null {
  // 优先级：主人明确在设置页填的生产配置 > 官方沙箱标准文件
  const appId = getSetting("alipay_app_id");
  const priv = getSetting("alipay_private_key");
  const pub = getSetting("alipay_public_key");
  if (appId && priv && pub) {
    return {
      mode: "production",
      appId,
      privateKey: priv,
      alipayPublicKey: pub,
      gateway: getSetting("alipay_gateway") || "https://openapi.alipay.com/gateway.do",
      sellerId: getSetting("alipay_seller_id") ?? "",
    };
  }
  return sandboxConfig();
}

export function alipayReady(): boolean {
  return currentConfig() !== null;
}

export function alipayMode(): "production" | "sandbox" | "simulate" {
  return currentConfig()?.mode ?? "simulate";
}

function sdkOf(): { cfg: AlipayConfig; sdk: AlipaySdk } {
  const cfg = currentConfig();
  if (!cfg) throw new Error("支付宝通道未配置");
  if (cached && cached.cfg.appId === cfg.appId && cached.cfg.privateKey === cfg.privateKey) return cached;
  cached = {
    cfg,
    sdk: new AlipaySdk({
      appId: cfg.appId,
      privateKey: cfg.privateKey,
      alipayPublicKey: cfg.alipayPublicKey,
      gateway: cfg.gateway,
      signType: "RSA2",
    }),
  };
  return cached;
}

function baseUrl(): string {
  return (process.env.MARKET_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3200}`).replace(/\/$/, "");
}

// 兼容 SDK 不同版本返回的驼峰/下划线键
function pick<T>(obj: Record<string, unknown>, ...keys: string[]): T | undefined {
  for (const k of keys) {
    if (obj[k] !== undefined) return obj[k] as T;
  }
  return undefined;
}

// ---- 下单：返回自动提交的 HTML 表单（必须浏览器渲染提交，禁止 URL 直跳）----
export function pagePayForm(outTradeNo: string, amount: number, subject: string): string {
  const { sdk } = sdkOf();
  const opts: Record<string, unknown> = {
    returnUrl: `${baseUrl()}/pay/return`, // 同步回跳 = 项目真实 GET 路由（只作结束通知，不作付款依据）
    bizContent: {
      out_trade_no: outTradeNo,
      total_amount: amount.toFixed(2), // 元，两位小数
      subject,
      product_code: "FAST_INSTANT_TRADE_PAY",
    },
  };
  const notifyUrl = (getSetting("alipay_notify_url") ?? "").trim();
  if (notifyUrl) opts.notifyUrl = notifyUrl; // 本地无公网地址就省略该字段（不传占位符），由服务端查单兜底
  return sdk.pageExec("alipay.trade.page.pay", "POST", opts) as unknown as string;
}

export type TradeState = "paid" | "waiting" | "closed" | "unknown";

// ---- 查单：显式状态映射（待支付/未知不报错、不判成功）----
export async function queryTrade(
  outTradeNo: string
): Promise<{ state: TradeState; tradeNo: string; totalAmount: string; raw?: string }> {
  const { sdk } = sdkOf();
  const r = (await sdk.exec("alipay.trade.query", {
    bizContent: { out_trade_no: outTradeNo },
  })) as Record<string, unknown>;
  const code = pick<string>(r, "code", "tradeStatus") ?? "";
  if (code === "40004" || code === "ACQ.TRADE_NOT_EXIST") {
    return { state: "unknown", tradeNo: "", totalAmount: "", raw: pick<string>(r, "subMsg", "sub_msg") ?? "交易不存在或未创建" };
  }
  const s = pick<string>(r, "tradeStatus", "trade_status") ?? "";
  return {
    state:
      s === "TRADE_SUCCESS" || s === "TRADE_FINISHED"
        ? "paid"
        : s === "WAIT_BUYER_PAY"
          ? "waiting"
          : s === "TRADE_CLOSED"
            ? "closed"
            : "unknown",
    tradeNo: pick<string>(r, "tradeNo", "trade_no") ?? "",
    totalAmount: pick<string>(r, "totalAmount", "total_amount") ?? "",
  };
}

// ---- 异步通知验签（POST 表单全参数，sign/sign_type 由 SDK 处理）----
export async function verifyNotify(params: Record<string, string>): Promise<boolean> {
  const { sdk } = sdkOf();
  return sdk.checkNotifySignV2(params);
}

export function notifyExpect(): { appId: string; sellerId: string } {
  const { cfg } = sdkOf();
  return { appId: cfg.appId, sellerId: cfg.sellerId };
}

// ---- 退款：新退款用新 out_request_no；重试必须复用原单号防重复退 ----
export async function refundTrade(
  outTradeNo: string,
  refundAmount: number,
  outRequestNo: string,
  reason = ""
): Promise<{ ok: boolean; fundChange: boolean; raw?: string }> {
  const { sdk } = sdkOf();
  const biz: Record<string, unknown> = {
    out_trade_no: outTradeNo,
    refund_amount: refundAmount.toFixed(2),
    out_request_no: outRequestNo,
  };
  if (reason) biz.refund_reason = reason;
  const r = (await sdk.exec("alipay.trade.refund", { bizContent: biz })) as Record<string, unknown>;
  const code = pick<string>(r, "code") ?? "";
  const fundChange = (pick<string>(r, "fundChange", "fund_change") ?? "N") === "Y";
  return { ok: code === "10000", fundChange, raw: pick<string>(r, "subMsg", "sub_msg") };
}

// ---- 退款查询：refund_status=REFUND_SUCCESS 才算退成 ----
export async function refundQuery(outTradeNo: string, outRequestNo: string): Promise<{ success: boolean; raw?: string }> {
  const { sdk } = sdkOf();
  const r = (await sdk.exec("alipay.trade.fastpay.refund.query", {
    bizContent: { out_trade_no: outTradeNo, out_request_no: outRequestNo },
  })) as Record<string, unknown>;
  const s = pick<string>(r, "refundStatus", "refund_status") ?? "";
  return { success: s === "REFUND_SUCCESS", raw: pick<string>(r, "subMsg", "sub_msg") };
}

// ---- 关闭交易：只关未付款订单 ----
export async function closeTrade(outTradeNo: string): Promise<{ ok: boolean; raw?: string }> {
  const { sdk } = sdkOf();
  const r = (await sdk.exec("alipay.trade.close", {
    bizContent: { out_trade_no: outTradeNo },
  })) as Record<string, unknown>;
  const code = pick<string>(r, "code") ?? "";
  return { ok: code === "10000", raw: pick<string>(r, "subMsg", "sub_msg") };
}
