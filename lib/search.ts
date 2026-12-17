// 互联网行情：可选接入，双引擎自动选择。
// ① Tavily（国外，填 tavily_api_key 激活）② 火山方舟联网搜索（现有 LLM Key 即用，端点是 ark/volces.com 自动激活）
// 都没有 → 诚实直说，绝不编数据。
import { getSetting } from "./db";
import { llmReady } from "./agent";

export interface WebQuote {
  title: string;
  url: string;
  snippet: string;
}

// 火山方舟端点探测（ark 控制台域名 / volces.com API 域名）
function isArkBase(base: string) {
  return /volces\.com|ark\.cn|ark\./i.test(base);
}

export function searchReady() {
  if (getSetting("tavily_api_key")) return true;
  return llmReady() && isArkBase(getSetting("llm_base_url") || "");
}

async function tavilySearch(q: string): Promise<{ engine: "tavily" | "none"; results: WebQuote[]; note: string }> {
  const key = getSetting("tavily_api_key");
  if (!key) return { engine: "none", results: [], note: "Tavily Key 未配置。" };
  const base = getSetting("tavily_base_url") || "https://api.tavily.com";
  try {
    const res = await fetch(`${base}/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: key, query: `${q} 价格 行情`, max_results: 6, include_answer: false }),
    });
    if (!res.ok) return { engine: "none", results: [], note: `搜索服务这会儿没答上（HTTP ${res.status}）——不编数据，稍后再试。` };
    const data = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] };
    const results = (data.results ?? [])
      .slice(0, 6)
      .map((r) => ({ title: r.title ?? "", url: r.url ?? "", snippet: (r.content ?? "").slice(0, 200) }));
    return {
      engine: "tavily",
      results,
      note: results.length
        ? "以上来自互联网搜索（Tavily），页面价格以商家实时为准；网内成交价以谈判握手那一刻为准。"
        : "搜索服务通了，但这组词没搜到结果——如实说，不编。",
    };
  } catch (e) {
    return { engine: "none", results: [], note: `搜索服务这会儿没通（${e instanceof Error ? e.message : "网络异常"}）——不编行情。` };
  }
}

// 火山方舟联网搜索：复用现有 LLM 配置。豆包 2.x 走 Responses API（/responses），
// tools=[{type:"web_search"}]；账号需在方舟控制台开通联网搜索插件（ToolNotOpen 时诚实指路）。
async function arkWebSearch(q: string): Promise<{ engine: "ark" | "none"; results: WebQuote[]; note: string }> {
  const base = getSetting("llm_base_url") || "";
  try {
    const res = await fetch(`${base}/responses`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getSetting("llm_api_key")}`,
      },
      body: JSON.stringify({
        model: getSetting("llm_model"),
        input: `联网搜索「${q}」当前的市场价格与行情：列出 3~5 条真实在售参考价（每条注明来源网站名和网址），最后给一句行情小结。只报搜到的真实信息，搜不到就直说，绝不编价格和链接。`,
        tools: [{ type: "web_search" }],
      }),
    });
    if (!res.ok) {
      const errText = (await res.text()).slice(0, 300);
      if (/ToolNotOpen|not activated/i.test(errText)) {
        return {
          engine: "none",
          results: [],
          note: "方舟账号还没开通「联网搜索」插件——控制台激活后即用（火山引擎控制台 → 公共内容插件，开通 web_search 按量付费包）。没激活我不编行情。",
        };
      }
      return { engine: "none", results: [], note: `方舟联网搜索没答上（HTTP ${res.status}）——不编数据，稍后再试。` };
    }
    const data = (await res.json()) as {
      output_text?: string;
      output?: {
        type?: string;
        url?: string;
        title?: string;
        content?: { type?: string; text?: string; annotations?: { type?: string; url?: string; title?: string }[] }[];
        annotations?: { type?: string; url?: string; title?: string }[];
      }[];
    };
    // 文本：output_text 优先，否则平铺 output 里 message 的 text
    let content = data.output_text ?? "";
    const urls: { title: string; url: string }[] = [];
    if (!content && Array.isArray(data.output)) {
      for (const item of data.output) {
        if (item.url) urls.push({ title: item.title ?? item.url, url: item.url });
        const parts = item.content ?? [];
        for (const p of parts) {
          if (p.text) content += (content ? "\n" : "") + p.text;
          for (const a of p.annotations ?? []) if (a.url) urls.push({ title: a.title ?? a.url, url: a.url });
        }
        for (const a of item.annotations ?? []) if (a.url) urls.push({ title: a.title ?? a.url, url: a.url });
      }
    }
    content = content.trim();
    if (!content) return { engine: "none", results: [], note: "方舟联网搜索通了，但这组词没搜到内容——如实说，不编。" };
    const results: WebQuote[] = [
      { title: "联网搜索摘要", url: urls[0]?.url ?? "", snippet: content.slice(0, 800) },
      ...urls.slice(0, 5).map((u) => ({ title: u.title, url: u.url, snippet: "" })),
    ];
    return {
      engine: "ark",
      results,
      note: `以上来自火山方舟联网搜索（豆包），${urls.length ? `共 ${urls.length} 条来源链接` : "来源见摘要内的引用"}，页面价格以商家实时为准；网内成交价以谈判握手那一刻为准。`,
    };
  } catch (e) {
    return { engine: "none", results: [], note: `方舟联网搜索这会儿没通（${e instanceof Error ? e.message : "网络异常"}）——不编行情。` };
  }
}

export async function webMarketResearch(
  query: string
): Promise<{ engine: "tavily" | "ark" | "none"; results: WebQuote[]; note: string }> {
  const q = query.trim();
  if (!q) return { engine: "none", results: [], note: "没有给关键词——不瞎搜，也不编。" };
  // 引擎选择：Tavily 优先（独立搜索），否则方舟端点自动走联网搜索
  if (getSetting("tavily_api_key")) return tavilySearch(q);
  if (llmReady() && isArkBase(getSetting("llm_base_url") || "")) return arkWebSearch(q);
  return {
    engine: "none",
    results: [],
    note: "互联网行情搜索服务没接上：方舟端点未配置（或非方舟端点），Tavily Key 也未填。节点之外的行情我不编——现在可查的只有网内报价（本节点 + 对等节点快照）。",
  };
}
