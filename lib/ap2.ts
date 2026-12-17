import crypto from "node:crypto";
import { myNodeId } from "./a2a";

// ══════ AP2 风格 mandate（Agent Payments Protocol, Google→FIDO）：可验证委托授权 ══════
// 「越权必批」的行业标准形态：审批不再只是自家 JSON，而是带签名的 mandate 凭证。
// 模拟签名（HMAC-SHA256，密钥=节点私有）；接真链路时换成设备绑定密钥/WebAuthn passkey。

const SECRET = process.env.MARKET_MANDATE_SECRET ?? "market-mandate-secret-v1";

export interface Mandate {
  ap2: "0.1";
  subject: string; // 授权人（主人）
  agent: string; // 受托 Agent（节点 ID）
  intent: "human_present" | "human_not_present"; // AP2：人是否在场
  scope: {
    item: string; // 授权标的
    max_price: number; // 单位价格上限
    qty: number; // 数量上限
    window_hours: number; // 有效时长
  };
  issued_at: string;
}

export function makeMandate(
  subject: string,
  scope: { item: string; max_price: number; qty: number }
): { mandate: Mandate; sig: string } {
  const mandate: Mandate = {
    ap2: "0.1",
    subject,
    agent: myNodeId(),
    intent: "human_present",
    scope: { ...scope, window_hours: 24 },
    issued_at: new Date().toISOString(),
  };
  return { mandate, sig: signMandate(mandate) };
}

export function signMandate(mandate: Mandate): string {
  return crypto.createHmac("sha256", SECRET).update(JSON.stringify(mandate)).digest("hex").slice(0, 40);
}

export function verifyMandate(mandate: Mandate | null | undefined, sig: string | null | undefined): boolean {
  if (!mandate || !sig) return false;
  if (mandate.agent !== myNodeId()) return false;
  const age = Date.now() - new Date(mandate.issued_at).getTime();
  if (age > mandate.scope.window_hours * 3600 * 1000) return false;
  return signMandate(mandate) === sig;
}
