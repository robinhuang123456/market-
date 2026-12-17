import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSign, generateKeyPairSync } from "node:crypto";
import { AlipaySdk } from "alipay-sdk";

// 支付宝 AI 网页应用收款 集成测试（离线可跑，不发起真实业务请求）：
// 1) 沙箱标准配置文件字段完整性（SDK 规则：Node.js 用 appPrivatePkcsKey=PKCS#1 原始值）
// 2) pageExec 生成收银台表单（POST 表单、含签名、网关与产品码正确）
// 3) checkNotifySignV2 验签机制：受控密钥对正例通过 / 篡改拒绝 / 伪造通知拒绝

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function sandboxCfg() {
  const p = path.join(root, ".alipay-sandbox.json");
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  const a = raw.appIds?.[0];
  assert.ok(a, "appIds[0] 必须存在");
  assert.ok(a.appId && /^\d{14,20}$/.test(a.appId), "appId 为 14-20 位数字");
  assert.ok(a.appPrivatePkcsKey && a.appPrivatePkcsKey.length > 100, "appPrivatePkcsKey（PKCS#1）存在");
  assert.ok(a.alipayPublicKey && a.alipayPublicKey.length > 100, "alipayPublicKey 存在");
  return a;
}

function sdkOf() {
  const a = sandboxCfg();
  return new AlipaySdk({
    appId: a.appId,
    privateKey: a.appPrivatePkcsKey, // 原始值直接进 SDK，禁止任何加工
    alipayPublicKey: a.alipayPublicKey,
    gateway: "https://openapi-sandbox.dl.alipaydev.com/gateway.do",
    signType: "RSA2",
  });
}

// 沙箱文件中的私钥是无 PEM 头尾的 PKCS#1 原始 base64（SDK 自己包装）；
// node:crypto 需要完整 PEM，按标准 64 字符换行补头尾（仅测试签名用，不改文件原值）
function pemPkcs1(raw) {
  const body = raw.replace(/-----BEGIN [^-]*-----/, "").replace(/-----END [^-]*-----/, "").replace(/\s+/g, "");
  return `-----BEGIN RSA PRIVATE KEY-----\n${(body.match(/.{1,64}/g) ?? []).join("\n")}\n-----END RSA PRIVATE KEY-----`;
}

// 按支付宝签名规则拼串（sign 不参与；raw 值）
function signContent(params) {
  return Object.keys(params)
    .filter((k) => k !== "sign" && params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
}

function signParams(privateKeyPem, params) {
  return createSign("RSA-SHA256").update(signContent(params), "utf8").sign(privateKeyPem, "base64");
}

function notifyParams(appId) {
  return {
    app_id: appId,
    trade_status: "TRADE_SUCCESS",
    out_trade_no: "TESTNOTIFY1",
    total_amount: "0.01",
    trade_no: "2026121122001400001",
    notify_type: "trade_status_sync",
    sign_type: "RSA2",
  };
}

test("沙箱配置文件字段完整（appPrivatePkcsKey / alipayPublicKey / appId）", () => {
  sandboxCfg();
});

test("pageExec 生成收银台表单：POST 到沙箱网关、含签名与产品码", () => {
  const sdk = sdkOf();
  const html = sdk.pageExec("alipay.trade.page.pay", "POST", {
    returnUrl: "http://localhost:3200/pay/return",
    bizContent: {
      out_trade_no: `TEST${Date.now()}`,
      total_amount: "0.01",
      subject: "集成测试单",
      product_code: "FAST_INSTANT_TRADE_PAY",
    },
  });
  assert.ok(typeof html === "string" && html.length > 200, "返回 HTML 表单");
  assert.ok(html.includes("openapi-sandbox.dl.alipaydev.com"), "提交到沙箱网关");
  assert.ok(html.includes("FAST_INSTANT_TRADE_PAY"), "网页支付产品码");
});

test("checkNotifySignV2：受控密钥对正例通过、篡改拒绝、伪造通知拒绝", () => {
  const a = sandboxCfg();

  // 正例 + 篡改例：临时密钥对模拟「支付宝侧签名 → 商户用支付宝公钥验签」机制
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const privPem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  const sdkV = new AlipaySdk({
    appId: a.appId,
    privateKey: a.appPrivatePkcsKey,
    alipayPublicKey: pubPem,
    gateway: "https://openapi-sandbox.dl.alipaydev.com/gateway.do",
    signType: "RSA2",
  });
  const params = notifyParams(a.appId);
  params.sign = signParams(privPem, params);
  assert.equal(sdkV.checkNotifySignV2({ ...params }), true, "合法通知验签通过");
  assert.equal(sdkV.checkNotifySignV2({ ...params, total_amount: "999.99" }), false, "篡改金额验签拒绝");

  // 伪造例：用应用私钥（而非支付宝私钥）签的通知，真实配置的支付宝公钥必须验不过
  const sdkReal = sdkOf();
  const forged = notifyParams(a.appId);
  forged.sign = signParams(pemPkcs1(a.appPrivatePkcsKey), forged);
  assert.equal(sdkReal.checkNotifySignV2({ ...forged }), false, "伪造通知验签拒绝");
});
