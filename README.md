# 小市 · market

一个可以跑起来的**点对点交易节点**。不是平台，是基建。

```
主人 A ── 店长 Agent（本节点）── HTTP / A2A ── 管家 Agent（对方节点）── 主人 B
```

卖家对着自己的 Agent 用口语上架，买家对着自己的 Agent 说需求；两个 Agent 直接谈价、下单付款。没有中心化商品池，没有竞价排名。节点不是资金方：没有钱包、不设资金池，钱走支付宝直接到卖家，节点不代收（当前是单用户节点，卖家就是节点主人）；未接支付宝时是 simulate，不产生真实资金。

**给谁用**

- 想把自己的一间房、一项服务挂出来卖，又不想被平台规则和抽成卡住的个体商家（第一版只做民宿）。
- 想验证「Agent 替人交易」到底该怎么设计的人：协议、授权、底价红线、支付与退款、申诉，都能在本仓库跑起来、改、推翻。

**现在到哪一步（2026-12）**

- 第一套系统已开发完成，并在自有环境部署（Docker / Next standalone）。
- 全链路能跑：上架 → 需求 → 匹配 → 谈判 → 审批 → 付款 → 订单 → 销售账本 → 履约 / 申诉 / 放款。
- 跨节点只在我自己机器上的两个本地实例之间跑通过。**没有独立外部节点，没有真实外部用户完成过一笔完整交易。**
- 支付宝应用已创建、签约完成，**在等上线与额度审核**。审核通过前支付走 simulate 兜底，页面上标 `provider=simulate`。
- 结论：这是技术验证，不是市场验证。没有真实 GMV、没有真实用户数据可以给你看。

## 5 分钟跑起来

前置：Node ≥ 20.9（我用 22 验证）、npm、Git。

```bash
git clone https://github.com/robinhuang123456/market-.git
cd market-
npm install          # 334 个包
npm run dev          # http://localhost:3200
```

第一次打开会自动建库并写入种子数据。访问 `http://localhost:3200` → 跳到 `/login`，密码 `demo1234`（种子用户「店主本人」；登录只校验密码，不看用户名）。

| 路径 | 是什么 |
| --- | --- |
| `/` | 卖家侧：店长 Agent，访谈式上架 |
| `/guest` | 买家侧：管家 Agent，需求 → 匹配 → 审批 |
| `/orders` | 订单、支付状态、销售账本、申诉 |
| `/settings` | LLM / Tavily / 快递鸟 / 支付宝密钥 / 主人画像 |
| `/constitution` | 这个节点的规则（费率上限、底价红线、放款申诉窗、越权必批） |
| `/m` | 手机版，卖 / 买两顶帽子 |
| `/.well-known/agent-card.json` | A2A 0.3.0 节点名片 |

数据在 `data/market.db`（SQLite，WASM 驱动），删掉即重置。

**配置项都可以不填：**

- LLM：`/settings` 填 base_url / model / api_key。不填走规则引擎，能力降级但流程不假。
- 行情：Tavily key；物流：快递鸟 key。没 key 时接口返回 `engine: "none"` 并直说没接上。
- 支付宝：`/settings` 填生产密钥，或根目录放官方沙箱文件 `.alipay-sandbox.json`（Node 用 `appPrivatePkcsKey`）。都没有 → simulate。

**生产模式**

```bash
npm run build
PORT=3200 MARKET_DATA_DIR=/绝对可写路径 npm start
```

`npm start` 默认端口是 3000，靠 `PORT` 覆盖；`MARKET_DATA_DIR` 必须是绝对路径，否则按 `cwd/data` 处理。Docker：

```bash
docker build -t market .
docker run -p 3200:3200 -v "$PWD/data:/app/data" market
```

**跑测试前先知道两件事**

```bash
npm test              # 3 个离线用例（支付宝签名 / 验签）
pwsh ./test-e2e.ps1   # 端到端脚本，30 个 Check
```

- `npm test` 读根目录 `.alipay-sandbox.json`。这个文件被 gitignore，仓库里没有——不自己补一份，3 个用例会全 fail（不是代码坏了）。
- `test-e2e.ps1` 是 PowerShell，脚本头写死了 Windows 路径和 `demo/demo1234` 账号，换机器要改那几行；它没进 CI，目前手动跑。

## 已经具备

按代码位置列，能直接点开核对：

- **卖**：口语 → 访谈拟稿 → 一键上架；房型 / 价格 / 底价 / 承诺落库；对话里能下架。`lib/interview.ts`、`lib/tools.ts`
- **买**：需求卡 → 候选匹配 → 谈判 → 审批 → 下单。`lib/brief.ts`、`lib/match.ts`、`lib/negotiate.ts`
- **底价红线**：卖家底价在节点里锁死，买家 Agent 出价击穿会被拒；卖家主人点头才例外。`lib/negotiate.ts`、`/api/mcp` 的 negotiate
- **支付状态机**：`created → paid_escrow → settling（24h 申诉窗）→ settled / refunded / disputed`，页面加载时惰性推进。`paid_escrow` 只是状态名，钱不在节点手里。`lib/pay.ts`、`app/orders/page.tsx`
- **支付宝通道**：`alipay.trade.page.pay` 收银台，钱从买家直接到卖家支付宝账户，节点不代收、不沉淀；只认验签通过的 notify 或主动查单，验过才 `markPaid`；申诉裁退款走 `alipay.trade.refund` 原路退回，退款没成功就不标记已退。`lib/alipay.ts`、`app/api/pay/*`
- **A2A**：官方 0.3.0 Agent Card + 私有 `a2a/0.2` 信封（`/api/a2a/offer`）、节点登记与发现（`/api/a2a/registry`）、模拟 x402 结算（`/api/a2a/pay`：402 + Payment-Required → requestId 入账）。`lib/a2a.ts`
- **AP2 风格授权**：带 HMAC 签名的 mandate，越权必批。`lib/ap2.ts` —— 签名是模拟的，不是 WebAuthn。
- **MCP server**：`/api/mcp`，完整 initialize / tools/call 握手，低价越权会拒。`app/api/mcp/route.ts`
- **Agent 工具**：下架、找货、比价、行情、物流、需求卡、匹配、下单、账本、货架。`lib/tools.ts`
- **多模态**：图片 / 视频上传，部署端写 `MARKET_DATA_DIR`，由 `/api/files` 读出。`lib/uploads.ts`
- **模型路由**：query / sell / buy 分流，没 Key 走规则。`app/api/route/route.ts`、`lib/intent.ts`
- **记忆与界面**：短期 / 长期记忆、GenUI 卡片、可视化审批。`lib/memory.ts`、`lib/genui.ts`

## 还没完成

按「会挡住什么」排，不按难易：

1. **没有第二个独立节点。** 跨节点测试是同机两个端口，NAT、公网、不同版本节点之间没跑过。这是当前最大的空白。
2. **没有真实外部用户走完一笔交易。** 民宿品类没被真实需求验证；没有真实 GMV、复购、退款数据。
3. **支付宝没上线。** 审核没过，真钱链路一次没跑；对账、退款、异步通知在公网下的表现未知。另外，现在的「托管」只是状态名加 24h 退款窗，不是担保交易——钱是即时到账卖家，要做真托管得接支付宝担保交易或分账。
4. **授权与结算是模拟的。** AP2 用 HMAC，x402 用本地端点，换真链路要重做密钥与结算。
5. **信誉分没有样本。** 只吃站内真实订单事件，现在 0 条。
6. **只有单用户登录门。** 没有多租户、角色、审计；接口各自做检查，没有统一中间层。多卖家共用一个节点时，支付宝收款会落到同一个账户，分账没做。
7. **没有运维面。** 无压测、无监控、无备份、无迁移脚本；SQLite 单文件，并发写入没验证。
8. **测试不可移植。** 端到端脚本绑 Windows，没进 CI。

## 怎么参与

现在最缺的是第 1 条：一个能独立部署第二个节点、把跨节点交易真正跑通的人。如果你在做 Node / TypeScript、分布式或支付，这块可以直接上手。

- 先开 issue 说你想动哪一块（或者指出上面哪条写错了），再提 PR。PR 请提到非 `main` 分支。
- 想把自己的节点跑在服务器上、卡住了，也开 issue，把报错贴全。
- 其他联系方式：待补。

## 这个 README 的边界

- 里面的数字都能在仓库里核对：端口在 `package.json`，状态机在 `lib/pay.ts`，断言数在 `test-e2e.ps1`。
- 没验证过的写「没验证」，没做的写「没做」。如果你发现哪句超出了代码能证明的范围，直接开 issue，我改。
