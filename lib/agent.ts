import { getSetting } from "./db";
import fs from "node:fs";
import path from "node:path";

// LLM 引擎：可选。无 Key 时全部用规则兜底可跑（诚实标注，不假装智能）
export function llmReady() {
  return Boolean(getSetting("llm_api_key"));
}

export interface LlmResult {
  content: string;
  toolCall?: { name: string; args: Record<string, unknown> };
}

// ══════ 全模态感知：耳朵（音频转写）+ 视频理解 ══════
// doubao-seed-2.0-lite 音视图文统一理解：音频走 input_audio，视频走 video_url
export async function omniSense(
  kind: "audio" | "video",
  dataUrl: string,
  mime: string,
  question: string
): Promise<string> {
  const base = getSetting("llm_base_url") || "https://api.openai.com/v1";
  const fmt = mime.includes("wav") ? "wav" : mime.includes("mp3") ? "mp3" : mime.includes("ogg") ? "ogg" : "webm";
  const part =
    kind === "audio"
      ? { type: "input_audio", input_audio: { data: dataUrl.split(",")[1] ?? "", format: fmt } }
      : { type: "video_url", video_url: { url: dataUrl } };
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getSetting("llm_api_key")}`,
    },
    body: JSON.stringify({
      model: getSetting("llm_model") || "doubao-seed-2.0-lite",
      messages: [{ role: "user", content: [part, { type: "text", text: question }] }],
      temperature: 0.2,
    }),
  });
  if (!res.ok) throw new Error(`omni ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return data.choices?.[0]?.message?.content ?? "";
}

// tools: OpenAI 兼容 function calling——UI 生效走协议通道（tool_calls），
// 结构化数据不再混进对话文本（根治「说出一坨 JSON」的结构化输出泄漏）。
export async function callLlm(
  messages: { role: string; content: string }[],
  tools?: unknown[]
): Promise<LlmResult> {
  const base = getSetting("llm_base_url") || "https://api.openai.com/v1";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getSetting("llm_api_key")}`,
    },
    body: JSON.stringify({
      model: getSetting("llm_model") || "gpt-4o-mini",
      messages,
      ...(tools ? { tools, tool_choice: "auto" } : {}),
      temperature: 0.4,
    }),
  });
  if (!res.ok) throw new Error(`LLM ${res.status}`);
  const data = (await res.json()) as {
    choices?: { message?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[];
  };
  const msg = data.choices?.[0]?.message;
  const tc = msg?.tool_calls?.[0];
  let args: Record<string, unknown> | undefined;
  if (tc?.function?.arguments) {
    try {
      args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
    } catch {
      args = undefined;
    }
  }
  return {
    content: msg?.content ?? "",
    toolCall: tc?.function?.name && args ? { name: tc.function.name, args } : undefined,
  };
}

// 视觉理解：小市的眼睛。接 OpenAI 兼容的多模态模型（image_url 传 base64）。
// 推荐模型（设置页填这三样即可）：doubao-seed-1.8（火山方舟，¥0.8/2，原生收视频）
// 或 glm-4.6v（智谱，¥1/3，视觉推理+工具调用）——都是 OpenAI 兼容协议。
// 无 Key / 模型不支持视觉 → 返回 null，调用方诚实兜底。
export async function visionDescribe(relUrl: string): Promise<string | null> {
  if (!llmReady()) return null;
  const abs = path.join(process.cwd(), "public", relUrl.replace(/^\/+/, ""));
  if (!fs.existsSync(abs)) return null;
  const ext = path.extname(abs).toLowerCase();
  const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".gif" ? "image/gif" : "image/jpeg";
  const b64 = fs.readFileSync(abs).toString("base64");
  try {
    const base = getSetting("llm_base_url") || "https://api.openai.com/v1";
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${getSetting("llm_api_key")}`,
      },
      body: JSON.stringify({
        model: getSetting("llm_model") || "gpt-4o-mini",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  "你是二手闲置商品鉴定助手。看这张商品图，输出一段可直接放进商品卡的卖点描述，" +
                  "包括：商品名（品牌+品类，认不出品牌就老实说认不出）、成色（几成新）、可见瑕疵、" +
                  "建议亮点。全部用中文，120 字以内，不要客套话。",
              },
              { type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } },
            ],
          },
        ],
        temperature: 0.3,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const out = data.choices?.[0]?.message?.content?.trim();
    return out || null;
  } catch {
    return null;
  }
}
