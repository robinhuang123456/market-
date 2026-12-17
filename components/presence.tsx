"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AgentAvatar } from "./agent-avatar";
import { GenUICard } from "./genui";
import { detectHat } from "@/lib/intent";

type Intent = "buy" | "sell" | "query" | "chat";

// ══════ 临在场景：主界面 = 小市情绪体的世界 ══════
// 一个形象，两顶帽子在肚子里：它自己听懂你要买还是卖（宪法：角色是帽子不是身份）。
// 买意图 → /api/chat（GenUI 账本/审批单）；卖意图 → /api/interview（拼商品卡→点头才在售）。

interface DraftItem {
  name: string;
  ref_price: number;
  base_price: number;
  unit?: string;
}
interface Draft {
  listing_name?: string;
  category?: string;
  guarantee_text?: string;
  photos?: string[];
  videos?: string[];
  items: DraftItem[];
}

type Hat = "buy" | "sell";

export function Presence() {
  const [hat, setHat] = useState<Hat>("buy"); // 当前会话上下文（连续访谈用的技能记忆）
  const [msgs, setMsgs] = useState<{ role: "me" | "ai"; content: string }[]>([
    { role: "ai", content: "在呢。想买什么、要卖什么，直接说就行——买和卖都是我办。" },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [mood, setMood] = useState("calm");
  const [viz, setViz] = useState<object | null>(null);
  const [convId, setConvId] = useState<number>(0);
  const [approval, setApproval] = useState<{ id: string; options: string[] } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [recording, setRecording] = useState(false);
  const recRef = useRef<MediaRecorder | null>(null);

  // 🎙 五感·耳朵：浏览器录音 → 上传转写 → 当作主人说的话
  async function toggleMic() {
    if (recRef.current && recRef.current.state === "recording") {
      recRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
        const dt = new DataTransfer();
        dt.items.add(new File([blob], `录音_${Date.now()}.webm`, { type: "audio/webm" }));
        void uploadFiles(dt.files);
      };
      recRef.current = mr;
      mr.start();
      setRecording(true);
    } catch {
      setMsgs((m) => [...m, { role: "ai", content: "麦克风没打开（浏览器可能拦了权限）——允许一下再试，或者先打字。" }]);
    }
  }
  const lastAi = [...msgs].reverse().find((m) => m.role === "ai");
  const lastMe = [...msgs].reverse().find((m) => m.role === "me");

  // 买帽：批准/驳回直接续审批流（choice 999 = 拒绝）；需求卡点头 → 开找
  const buyHandlers = useMemo(
    () => ({
      approve: (p: Record<string, unknown>) => void push({ resolveApprovalId: String(p.approvalId), choice: 0 }, "批准成交", "buy"),
      reject: (p: Record<string, unknown>) => void push({ resolveApprovalId: String(p.approvalId), choice: 999 }, "驳回", "buy"),
      confirm: () => void push({ message: "确认开找" }, "确认开找", "buy"),
      refresh: () => void push({ message: "今天销售额多少" }, undefined, "buy"),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  // 卖帽：点头才在售 / 先放一放
  const sellHandlers = useMemo(
    () => ({
      commit: () => {
        if (!draft) return;
        void push({ commit: true, draft }, "（点头，确认上架）");
      },
      discard: () => {
        setDraft(null);
        setViz(null);
        setMood("calm");
        setMsgs((m) => [...m, { role: "ai", content: "好，先放一放。碎片我记着，随时接着拼。" }]);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft]
  );

  async function push(body: Record<string, unknown>, echo?: string, forceHat?: Hat) {
    setBusy(true);
    if (echo) setMsgs((m) => [...m, { role: "me", content: echo }]);
    const h = forceHat ?? hat; // 用本次消息判定的意图，避免 setState 闭包竞态
    try {
      const url = h === "buy" ? "/api/chat" : "/api/interview";
      // 短期记忆贯通：卖帽访谈带上最近 8 轮对话（失忆是「傻」的根源之一）
      const history = msgs.slice(-8).map((m) => ({ role: m.role === "me" ? "user" : "assistant", content: m.content }));
      const payload = h === "buy" ? { ...body, conversationId: convId || undefined } : { ...body, history };
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        reply?: string;
        conversationId?: number;
        approvalId?: string;
        options?: string[];
        viz?: object;
        mood?: string;
        draft?: Draft;
        done?: boolean;
        committed?: boolean;
        error?: string;
      };
      if (data.conversationId) setConvId(data.conversationId);
      if (h === "buy") {
        if (data.approvalId && data.options) setApproval({ id: data.approvalId, options: data.options });
        else setApproval(null);
        setViz(data.viz ?? null);
        setMood(data.mood ?? "calm");
      } else {
        // 卖帽情绪：拼图中=think，齐了=ask（等你点头），上架成功=celebrate
        if (data.committed) {
          setDraft(null);
          setViz(null);
          setMood("celebrate");
        } else if (data.draft) {
          setDraft(data.draft);
          setMood(data.done ? "ask" : "think");
          if (data.done) {
            setViz({
              root: "draft",
              elements: {
                draft: { type: "ListingDraft", _side: "r", props: { ...data.draft } },
              },
            });
          } else setViz(null);
        }
      }
      setMsgs((m) => [...m, { role: "ai", content: data.reply ?? data.error ?? "（没有回应）" }]);
    } catch {
      setMsgs((m) => [...m, { role: "ai", content: "网络不通，这句没送到。" }]);
      setMood("worried");
    } finally {
      setBusy(false);
    }
  }

  // 先问路由器（第一跳模型看原话决定管道；失败回退正则），再派工
  async function routeAndSend(text: string, echoPrefix = "") {
    const regex = detectHat(text);
    let intent: Intent = regex === "none" || regex === "both" ? "chat" : (regex as Intent);
    try {
      const res = await fetch("/api/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          draft: draft ?? undefined,
          history: msgs.slice(-6).map((m) => ({ role: m.role === "me" ? "user" : "assistant", content: m.content })),
        }),
      });
      const data = (await res.json()) as { intent?: Intent; engine?: string };
      if (data.intent) intent = data.intent;
    } catch {
      /* 路由器没通：用正则兜底，不拦路 */
    }
    if (intent === "sell") {
      setHat("sell");
      await push({ text, draft: draft ?? { items: [] } }, echoPrefix + text, "sell");
    } else {
      // 买/查/闲聊都进管家这条链：由模型自己接话，上架访谈不吞普通聊天
      if (intent === "buy") setHat("buy");
      await push({ message: text }, echoPrefix + text, "buy");
    }
  }

  function send() {
    const t = input.trim();
    if (!t || busy) return;
    setInput("");
    void routeAndSend(t);
  }

  function choose(i: number, label: string) {
    if (!approval || busy) return;
    const a = approval;
    setApproval(null);
    void push({ resolveApprovalId: a.id, choice: i }, label);
  }

  // 📎 上传：文档读出内容直接喂访谈（小市真的"读"懂）；图/视频收下挂商品卡，看不懂直说
  async function sendLike(text: string) {
    // 语音/文件转写文本与打字走同一条路由（模型第一跳 → 管道派工）
    await routeAndSend(text, "🎙 ");
    setInput("");
  }

  async function uploadFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    for (const f of Array.from(files)) {
      const form = new FormData();
      form.append("file", f);
      setBusy(true);
      try {
        const res = await fetch("/api/upload", { method: "POST", body: form });
        const data = (await res.json()) as { kind?: string; name?: string; url?: string; extracted?: string; error?: string; note?: string };
        if (data.error) {
          setMsgs((m) => [...m, { role: "ai", content: data.error! }]);
        } else if (data.kind === "doc") {
          if (data.extracted) {
            setMsgs((m) => [...m, { role: "ai", content: `读完了《${data.name}》，要点我记进商品卡了。` }]);
            await push({ text: data.extracted, draft: draft ?? { items: [] } }, `给小市发了文件：${data.name}`, "sell");
          } else {
            setMsgs((m) => [...m, { role: "ai", content: `《${data.name}》收到了，但这份文档我读不出内容（可能是二进制格式）——把要点直接说给我吧。` }]);
          }
        } else if (data.kind === "image") {
          setDraft((d) => ({ ...(d ?? { items: [] }), photos: [...(d?.photos ?? []), data.url!] }));
          if (data.extracted) {
            // 眼睛在线：看图写出的卖点直接进商品卡
            setMsgs((m) => [...m, { role: "ai", content: `图我看过了（${data.name}），要点已记进商品卡。` }]);
            await push({ text: data.extracted, draft: draft ?? { items: [] } }, `给小市发了图片：${data.name}`, "sell");
          } else {
            setMsgs((m) => [...m, { role: "ai", content: `图收到了（${data.name}），会挂在商品卡上。我的眼睛还没配视觉模型，图里的品牌、成色看不出——你补一句，或到设置页接一个视觉模型 Key，我就能自己看。` }]);
          }
        } else if (data.kind === "video") {
          setDraft((d) => ({ ...(d ?? { items: [] }), videos: [...(d?.videos ?? []), data.url!] }));
          if (data.extracted) {
            setMsgs((m) => [...m, { role: "ai", content: `视频我看完了（${data.name}），要点记进商品卡了。` }]);
            await push({ text: data.extracted, draft: draft ?? { items: [] } }, `给小市发了视频：${data.name}`, "sell");
          } else {
            setMsgs((m) => [...m, { role: "ai", content: data.note ?? `视频收到了（${data.name}），会挂在商品卡上——内容我还没看懂，卖点你帮我说一句。` }]);
          }
        } else if (data.kind === "audio") {
          if (data.extracted) {
            // 耳朵在线：转写文本当作主人说的话，走正常对话流
            setMsgs((m) => [...m, { role: "me", content: `🎙 ${data.extracted}` }]);
            await sendLike(data.extracted);
          } else {
            setMsgs((m) => [...m, { role: "ai", content: data.note ?? `语音收到了，但我没听清内容——直接打字给我吧。` }]);
          }
        }
      } catch {
        setMsgs((m) => [...m, { role: "ai", content: "文件没传上去，再试一次。" }]);
      }
      setBusy(false);
    }
  }

  return (
    <div className="presence">
      <div className="pp-top">
        <div className="pp-brand">自由市场 · 你的小市</div>
        <div className="pp-links">
          <a href="/orders">订单</a>
          <a href="/constitution">宪法</a>
          <a href="/m">手机版</a>
        </div>
      </div>

      <div className="pp-stage">
        <div className="agent-row pp-agent-row">
          <div className="pp-orb-scale">
            <AgentAvatar mood={mood} name="小市" talking={busy} />
          </div>
          <div className="agent-viz">
            {viz && <GenUICard spec={viz} handlers={hat === "buy" ? buyHandlers : sellHandlers} />}
          </div>
        </div>

        {lastMe && <div className="pp-me">{lastMe.content}</div>}
        {lastAi && (
          <div className={`pp-bubble${busy ? " typing" : ""}`}>
            {busy ? "小市在办…" : lastAi.content}
          </div>
        )}

        {approval && (
          <div className="pp-approval">
            <div className="small">管家拿不准，等你拍板：</div>
            <div className="approval-options">
              {approval.options.map((o, i) => (
                <button key={i} className="btn small" onClick={() => choose(i, o)} disabled={busy}>
                  {o}
                </button>
              ))}
              <button className="btn small danger" onClick={() => choose(approval.options.length, "取消")} disabled={busy}>
                先不买
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="pp-input-row">
        <button
          className="pp-clip"
          title={recording ? "停止录音并发给小市" : "对小市说话（按住生活节奏，说完再点一次）"}
          onClick={toggleMic}
          disabled={busy}
          style={recording ? { background: "#cf6a5a", borderColor: "#cf6a5a" } : undefined}
        >
          {recording ? "⏹" : "🎙"}
        </button>
        <button
          className="pp-clip"
          title="发图片 / 视频 / 语音 / 文档给小市"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
        >
          📎
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="image/*,video/mp4,video/mov,audio/wav,audio/mp3,audio/ogg,audio/m4a,audio/webm,.txt,.md,.csv,.json"
          style={{ display: "none" }}
          onChange={(e) => {
            void uploadFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          value={input}
          placeholder="对小市说：想买什么、要卖什么，或者随便聊"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          disabled={busy}
        />
        <button className="btn primary" onClick={send} disabled={busy || !input.trim()}>
          说
        </button>
      </div>
      <div className="pp-foot">没有中心 · 你的 Agent 只站你这边 · 底价红线代码级锁死 · 钱进托管钥匙在你手里</div>
    </div>
  );
}
