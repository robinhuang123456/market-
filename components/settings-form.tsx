"use client";

import { useEffect, useState } from "react";

// 设置表单：LLM（可选，无 Key 全站照跑）/ 主人画像 / 改密码 / 对等节点（手动登记 + 自动发现）
export function SettingsForm({
  initial,
}: {
  initial: {
    llm_base_url?: string;
    llm_model?: string;
    has_key: boolean;
    alipay_app_id?: string;
    alipay_gateway?: string;
    alipay_ready?: boolean;
    tavily_ready?: boolean;
    kdniao_ready?: boolean;
    peers?: string;
  };
}) {
  const [llmBase, setLlmBase] = useState(initial.llm_base_url ?? "");
  const [llmModel, setLlmModel] = useState(initial.llm_model ?? "");
  const [llmKey, setLlmKey] = useState("");
  const [aliApp, setAliApp] = useState(initial.alipay_app_id ?? "");
  const [aliGateway, setAliGateway] = useState(initial.alipay_gateway ?? "");
  const [aliPriv, setAliPriv] = useState("");
  const [aliPub, setAliPub] = useState("");
  const [aliSeller, setAliSeller] = useState("");
  const [aliNotify, setAliNotify] = useState("");
  const [tavilyKey, setTavilyKey] = useState("");
  const [kdnKey, setKdnKey] = useState("");
  const [kdnEbid, setKdnEbid] = useState("");
  const [persona, setPersona] = useState({ budget_band: "", prefer: "", avoid: "", habit: "" });
  const [pw, setPw] = useState("");
  const [peerUrl, setPeerUrl] = useState("");
  const [seedText, setSeedText] = useState("");
  const [seeds, setSeeds] = useState<string[]>([]);
  const [discovery, setDiscovery] = useState<{ ts: number; online: number; offline: number; newNodes: string[] } | null>(null);
  const [peers, setPeers] = useState<{ node_id: string; url: string; reachable?: boolean; status?: string; source?: string }[]>([]);
  const [msg, setMsg] = useState("");

  const refresh = () =>
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d) => {
        if (d.persona) setPersona(d.persona);
        if (d.peers) setPeers(d.peers);
        if (d.seeds) setSeeds(d.seeds);
        setSeedText((d.seeds ?? []).join("\n"));
        if (d.discovery) setDiscovery(d.discovery);
      })
      .catch(() => {});

  useEffect(() => {
    void refresh();
  }, []);

  async function save(body: Record<string, unknown>, ok: string) {
    setMsg("…");
    const res = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; summary?: unknown };
    setMsg(data.ok || data.summary ? ok : (data.error ?? "保存失败"));
  }

  return (
    <div>
      <div className="card">
        <div className="card-title">LLM 接入（可选）</div>
        <div className="muted small mb16">
          {initial.has_key ? "已配置——对话走大模型。" : "未配置——全站用规则兜底照常工作，不假装智能。"}
        </div>
        <div className="grid">
          <div>
            <label>API Base URL</label>
            <input value={llmBase} placeholder="https://api.openai.com/v1" onChange={(e) => setLlmBase(e.target.value)} />
          </div>
          <div>
            <label>模型名</label>
            <input value={llmModel} placeholder="gpt-4o-mini" onChange={(e) => setLlmModel(e.target.value)} />
          </div>
        </div>
        <label>API Key（留空则不修改）</label>
        <input type="password" value={llmKey} placeholder={initial.has_key ? "已保存，留空保持不变" : "sk-…"} onChange={(e) => setLlmKey(e.target.value)} />
        <div className="mt16">
          <button
            className="btn primary small"
            onClick={() => save({ llm_base_url: llmBase, llm_model: llmModel, llm_api_key: llmKey || undefined }, "LLM 已保存")}
          >
            保存 LLM
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">支付宝真钱通道（可选）</div>
        <div className="muted small mb16">
          {initial.alipay_ready
            ? "已配置——托管付款走支付宝收银台（验签通知/查单确认后入托管）。"
            : "未配置——付款走本机 simulate 通道（诚实标注）。在支付宝开放平台开通「AI 网页应用收款」后填这里。"}
        </div>
        <div className="grid">
          <div>
            <label>AppId</label>
            <input value={aliApp} placeholder="2019xxxxxxxx" onChange={(e) => setAliApp(e.target.value)} />
          </div>
          <div>
            <label>网关（沙箱默认）</label>
            <input value={aliGateway} placeholder="https://openapi-sandbox.dl.alipaydev.com/gateway.do" onChange={(e) => setAliGateway(e.target.value)} />
          </div>
        </div>
        <label>应用私钥（PKCS#1，留空不修改）</label>
        <input type="password" value={aliPriv} placeholder={initial.alipay_ready ? "已保存，留空保持不变" : "-----BEGIN RSA PRIVATE KEY-----"} onChange={(e) => setAliPriv(e.target.value)} />
        <label>支付宝公钥（留空不修改）</label>
        <input type="password" value={aliPub} placeholder={initial.alipay_ready ? "已保存，留空保持不变" : "MIIB…"} onChange={(e) => setAliPub(e.target.value)} />
        <div className="grid">
          <div>
            <label>卖家 PID（可选，通知校验用）</label>
            <input value={aliSeller} placeholder="2088…" onChange={(e) => setAliSeller(e.target.value)} />
          </div>
          <div>
            <label>公网通知地址（可选，没配走查单兜底）</label>
            <input value={aliNotify} placeholder="https://your-domain.com/api/pay/notify" onChange={(e) => setAliNotify(e.target.value)} />
          </div>
        </div>
        <div className="mt16">
          <button
            className="btn primary small"
            onClick={() =>
              save(
                {
                  alipay_app_id: aliApp,
                  alipay_gateway: aliGateway,
                  alipay_private_key: aliPriv || undefined,
                  alipay_public_key: aliPub || undefined,
                  alipay_seller_id: aliSeller,
                  alipay_notify_url: aliNotify,
                },
                "支付宝配置已保存"
              )
            }
          >
            保存支付宝
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">互联网行情（可选）</div>
        <div className="muted small mb16">
          {initial.tavily_ready
            ? "已配置 Tavily——管家可搜节点之外的互联网行情，带来源链接，不编数。"
            : "双引擎自动选择：LLM 是火山方舟端点时自动开豆包联网搜索（现有 Key 即用，几分钱/次）；也可填 Tavily Key（免费 1000 次/月）。都没有 → 全网行情直说「没接上」，只查网内报价。"}
        </div>
        <label>Tavily API Key（可选，留空不修改）</label>
        <input type="password" value={tavilyKey} placeholder={initial.tavily_ready ? "已保存，留空保持不变" : "tvly-…"} onChange={(e) => setTavilyKey(e.target.value)} />
        <div className="mt16">
          <button className="btn primary small" onClick={() => save({ tavily_api_key: tavilyKey || undefined }, "Tavily 已保存，互联网行情已激活")}>
            保存行情搜索
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">承运商物流（快递鸟，可选）</div>
        <div className="muted small mb16">
          {initial.kdniao_ready
            ? "已配置——登记运单号后可查官方实时轨迹，状态以承运商为准。"
            : "未配置——物流只有手动登记，直说「官方查询没接上」。kdniao.com 免费注册（即时查询 500 次/天，免费版覆盖申通/圆通/百世/极兔），EBusinessID + ApiKey 填这里即激活。"}
        </div>
        <div className="grid">
          <div>
            <label>EBusinessID</label>
            <input value={kdnEbid} placeholder="注册后后台查看" onChange={(e) => setKdnEbid(e.target.value)} />
          </div>
          <div>
            <label>ApiKey（留空不修改）</label>
            <input type="password" value={kdnKey} placeholder={initial.kdniao_ready ? "已保存，留空保持不变" : ""} onChange={(e) => setKdnKey(e.target.value)} />
          </div>
        </div>
        <div className="mt16">
          <button className="btn primary small" onClick={() => save({ kdniao_ebusiness_id: kdnEbid, kdniao_api_key: kdnKey || undefined }, "快递鸟已保存，官方轨迹已激活")}>
            保存承运商
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">主人画像（宪法6：Agent 记住主人）</div>
        <div className="muted small mb16">管家每次替你挑货都参考这里——排序在你这边，不在任何中心。</div>
        <div className="grid">
          <div>
            <label>预算带</label>
            <input value={persona.budget_band} placeholder="100-500" onChange={(e) => setPersona({ ...persona, budget_band: e.target.value })} />
          </div>
          <div>
            <label>偏好</label>
            <input value={persona.prefer} placeholder="性价比、直订更省" onChange={(e) => setPersona({ ...persona, prefer: e.target.value })} />
          </div>
          <div>
            <label>忌讳</label>
            <input value={persona.avoid} placeholder="不想要的（如「山景」）" onChange={(e) => setPersona({ ...persona, avoid: e.target.value })} />
          </div>
          <div>
            <label>习惯</label>
            <input value={persona.habit} placeholder="周末出游，先看省多少" onChange={(e) => setPersona({ ...persona, habit: e.target.value })} />
          </div>
        </div>
        <div className="mt16">
          <button className="btn primary small" onClick={() => save({ persona }, "画像已保存")}>
            保存画像
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">改密码</div>
        <label>新密码</label>
        <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <div className="mt16">
          <button className="btn small" disabled={!pw} onClick={() => { void save({ newPassword: pw }, "密码已改，下次登录生效"); setPw(""); }}>
            改密码
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">对等节点（点对点网络）</div>
        <div className="muted small mb16">
          手动登记 + 自动发现。自动发现没有中心目录：你给几个种子入口，节点间就互相传染发现，每 10 分钟心跳巡一轮。
        </div>
        {discovery && (
          <div className="muted small mb16">
            上轮巡网：{new Date(discovery.ts).toLocaleTimeString("zh-CN")} · 在线 {discovery.online} / 离线 {discovery.offline}
            {discovery.newNodes.length > 0 ? ` · 传染新发现 ${discovery.newNodes.length} 个` : " · 没有新节点"}
          </div>
        )}
        {peers.length > 0 && (
          <table className="mb16">
            <thead>
              <tr>
                <th>节点</th>
                <th>地址</th>
                <th>来源</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {peers.map((p) => (
                <tr key={p.node_id || p.url}>
                  <td className="small">{p.node_id || "—"}</td>
                  <td className="small muted">{p.url}</td>
                  <td>
                    <span className="badge gray">{p.source === "seed" ? "种子" : p.source === "gossip" ? "传染" : "手动"}</span>
                  </td>
                  <td>
                    <span className={`badge ${p.reachable ? "green" : "red"}`}>{p.reachable ? "可达" : "不可达"}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="chat-input-row">
          <input value={peerUrl} placeholder="手动登记：http://localhost:3201" onChange={(e) => setPeerUrl(e.target.value)} />
          <button
            className="btn primary"
            disabled={!peerUrl}
            onClick={async () => {
              setMsg("…");
              const res = await fetch("/api/settings", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ registerUrl: peerUrl }),
              });
              const data = (await res.json()) as { ok?: boolean; error?: string; note?: string };
              if (data.ok) {
                setMsg(data.note ?? "已登记");
                setPeerUrl("");
                void refresh();
              } else setMsg(data.error ?? "登记失败");
            }}
          >
            登记
          </button>
        </div>
        <label className="mt16">种子节点（自动发现入口，每行一个地址；空 = 没给种子，只剩手动登记）</label>
        <textarea
          value={seedText}
          rows={2}
          placeholder={"http://localhost:3201\nhttps://friend.example.com"}
          onChange={(e) => setSeedText(e.target.value)}
        />
        <div className="mt16 chat-input-row">
          <button
            className="btn small"
            onClick={async () => {
              setMsg("…");
              const res = await fetch("/api/settings", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ seeds: seedText }),
              });
              const data = (await res.json()) as { ok?: boolean; error?: string };
              if (data.ok) {
                setMsg("种子已保存并登记");
                void refresh();
              } else setMsg(data.error ?? "保存失败");
            }}
          >
            保存种子
          </button>
          <button
            className="btn small"
            onClick={async () => {
              setMsg("巡网中…");
              const res = await fetch("/api/settings", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ discoverNow: true }),
              });
              const data = (await res.json()) as { ok?: boolean; note?: string; error?: string };
              setMsg(data.note ?? data.error ?? "巡网失败");
              void refresh();
            }}
          >
            立即巡网
          </button>
        </div>
        {msg && <div className="small mt16 ok-text">{msg}</div>}
      </div>
    </div>
  );
}
