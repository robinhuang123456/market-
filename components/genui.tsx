"use client";

import { useMemo } from "react";
import { createCustomRegistry, JsonRenderActivityRenderer } from "@tdesign-react/chat";
import type { ComponentRenderProps, ComponentRegistry } from "@tdesign-react/chat";

// ══════ GenUI 渲染层：把 Agent 说的内容长成组件（墨玉与铜配色）══════

type AnyProps = Record<string, unknown>;

const panelStyle: React.CSSProperties = {
  background: "rgba(30,24,17,.94)",
  border: "1px solid rgba(255,154,106,.3)",
  borderRadius: 14,
  padding: "14px 16px",
  boxShadow: "0 18px 44px rgba(0,0,0,.55)",
  marginTop: 10,
  maxWidth: 420,
};
const ptStyle: React.CSSProperties = {
  fontSize: 10.5,
  letterSpacing: ".25em",
  color: "#6e6555",
  marginBottom: 10,
};

// —— 今日账本：大数字 + 条形图（真实订单数据）——
function SalesLedger({ element }: ComponentRenderProps<AnyProps>) {
  const { title, revenue = 0, escrowed = 0, saved = 0, orders = 0, items = [] } = element.props as {
    title?: string;
    revenue?: number;
    escrowed?: number;
    saved?: number;
    orders?: number;
    items?: Array<{ name: string; amount: number }>;
  };
  const max = Math.max(1, ...items.map((i) => i.amount));
  return (
    <div style={panelStyle}>
      <div style={ptStyle}>{title ?? "今日账本"}</div>
      <div style={{ display: "flex", gap: 22 }}>
        <div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "#ff9a6a" }}>¥{revenue}</div>
          <div style={{ fontSize: 10.5, color: "#a89e8c" }}>成交额 · {orders} 笔</div>
        </div>
        <div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "#3ecf95" }}>¥{escrowed}</div>
          <div style={{ fontSize: 10.5, color: "#a89e8c" }}>已托管</div>
        </div>
        <div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "#ffc46a" }}>¥{saved}</div>
          <div style={{ fontSize: 10.5, color: "#a89e8c" }}>让利（锚价−成交）</div>
        </div>
      </div>
      {items.length > 0 && (
        <div style={{ display: "flex", alignItems: "flex-end", gap: 14, height: 120, marginTop: 22, marginBottom: 6 }}>
          {items.map((it, i) => (
            <div key={it.name} style={{ flex: 1, textAlign: "center", display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
              <div style={{ fontSize: 10, color: "#efe9dd", marginBottom: 3 }}>¥{it.amount}</div>
              <div
                style={{
                  height: Math.max(10, Math.round((it.amount / max) * 84)),
                  background: "linear-gradient(180deg,#ff9a6a,#c2502a)",
                  borderRadius: "5px 5px 0 0",
                  animation: "barUp .8s cubic-bezier(.34,1.3,.5,1) backwards",
                  animationDelay: `${i * 0.12}s`,
                }}
              />
              <div style={{ fontSize: 9.5, color: "#a89e8c", marginTop: 5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {it.name}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// —— 审批单：批准 / 驳回（动作回传聊天流）——
function ApprovalCard({ element, onAction }: ComponentRenderProps<AnyProps>) {
  const { approvalId, title, lines = [], highlight } = element.props as {
    approvalId?: string;
    title?: string;
    lines?: string[];
    highlight?: string;
  };
  const mark = (l: string) => {
    if (highlight && l.includes(highlight)) {
      const [a, ...rest] = l.split(highlight);
      return (
        <>
          {a}
          <b style={{ color: "#ffc46a" }}>{highlight}</b>
          {rest.join(highlight)}
        </>
      );
    }
    return l;
  };
  return (
    <div style={{ ...panelStyle, border: "1px dashed rgba(255,196,106,.5)" }}>
      <div style={{ ...ptStyle, color: "#c98a2d" }}>✋ 审批单 · 超出我的权限</div>
      <div style={{ fontFamily: "'Noto Serif SC',serif", fontSize: 16, fontWeight: 600, marginBottom: 8 }}>{title}</div>
      {lines.map((l, i) => (
        <div key={i} style={{ fontSize: 12.5, color: "#a89e8c", lineHeight: 2.1 }}>
          {mark(l)}
        </div>
      ))}
      <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
        <button
          style={{ flex: 1, border: "none", borderRadius: 10, padding: "10px 0", fontSize: 12.5, fontWeight: 600, background: "#ffc46a", color: "#2a1f0e", cursor: "pointer" }}
          onClick={() => onAction?.({ action: "approve", params: { approvalId } })}
        >
          批准成交
        </button>
        <button
          style={{ flex: 1, border: "none", borderRadius: 10, padding: "10px 0", fontSize: 12.5, background: "rgba(255,255,255,.1)", color: "#a89e8c", cursor: "pointer" }}
          onClick={() => onAction?.({ action: "reject", params: { approvalId } })}
        >
          驳回
        </button>
      </div>
    </div>
  );
}

// —— 商品卡草稿：上架访谈的拼图结果（确认才在售）——
function ListingDraft({ element, onAction }: ComponentRenderProps<AnyProps>) {
  const { listing_name, category, guarantee_text, notes, items = [] } = element.props as {
    listing_name?: string;
    category?: string;
    guarantee_text?: string;
    notes?: string;
    items?: Array<{ name: string; ref_price: number; base_price: number; unit?: string }>;
  };
  return (
    <div style={{ ...panelStyle, border: "1px solid rgba(63,174,127,.4)" }}>
      <div style={{ ...ptStyle, color: "#3fae7f" }}>🧾 商品卡 · 拼好了等你点头</div>
      <div style={{ fontFamily: "'Noto Serif SC',serif", fontSize: 16, fontWeight: 600, marginBottom: 8 }}>
        {listing_name ?? "（未命名）"}
        <span style={{ fontSize: 11, color: "#8aa196", fontWeight: 400, marginLeft: 8 }}>
          {category === "hotel" ? "酒店类目" : "通用商品"}
        </span>
      </div>
      {notes && (
        <div style={{ fontSize: 12, color: "#c9bfa8", lineHeight: 2, marginBottom: 6 }}>成色：{notes}</div>
      )}
      {guarantee_text && (
        <div style={{ fontSize: 12, color: "#a89e8c", lineHeight: 2, marginBottom: 6 }}>承诺：{guarantee_text}</div>
      )}
      {(items as Array<Record<string, unknown>>).map((it, i) => (
        <div key={i} style={{ fontSize: 12.5, lineHeight: 2.1, color: "#e8f0ec" }}>
          {String(it.name ?? "")} · 锚价 <b style={{ color: "#ffc46a" }}>¥{String(it.ref_price ?? "—")}</b>
          {" "}· 底价 <b style={{ color: "#cf6a5a" }}>¥{String(it.base_price ?? "—")}</b>
          {it.unit ? ` / ${String(it.unit)}` : ""}
        </div>
      ))}
      <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
        <button
          style={{ flex: 1, border: "none", borderRadius: 10, padding: "10px 0", fontSize: 12.5, fontWeight: 600, background: "#3fae7f", color: "#0e1f16", cursor: "pointer" }}
          onClick={() => onAction?.({ action: "commit", params: {} })}
        >
          确认上架
        </button>
        <button
          style={{ flex: 1, border: "none", borderRadius: 10, padding: "10px 0", fontSize: 12.5, background: "rgba(255,255,255,.08)", color: "#8aa196", cursor: "pointer" }}
          onClick={() => onAction?.({ action: "discard", params: {} })}
        >
          先放一放
        </button>
      </div>
    </div>
  );
}

// 在售货架：主人的全部在售商品一览
function ListingGrid({ element }: ComponentRenderProps<AnyProps>) {
  const { title, items = [] } = element.props as {
    title?: string;
    items?: Array<{ name: string; ref_price: number; base_price: number; unit?: string; photos?: number }>;
  };
  return (
    <div style={{ ...panelStyle, border: "1px solid rgba(255,154,106,.35)" }}>
      <div style={{ ...ptStyle, color: "#ff9a6a" }}>🪴 在售货架 · {title ?? "全部"}</div>
      {(items as Array<Record<string, unknown>>).length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#8aa196", lineHeight: 2 }}>货架空着——对我说「卖 XX，最少 X 元」，我帮你挂上去。</div>
      ) : (
        (items as Array<Record<string, unknown>>).map((it, i) => (
          <div key={i} style={{ fontSize: 12.5, lineHeight: 2.1, color: "#e8f0ec" }}>
            {it.photos ? "🖼 " : "· "}
            {String(it.name ?? "")} · 锚价 <b style={{ color: "#ffc46a" }}>¥{String(it.ref_price ?? "—")}</b>
            {" "}· 底价 <b style={{ color: "#cf6a5a" }}>¥{String(it.base_price ?? "—")}</b>
            {it.unit ? ` / ${String(it.unit)}` : ""}
          </div>
        ))
      )}
    </div>
  );
}

// 物流卡：真实记录 + 诚实标注（承运商 API 未接入）
function LogisticsCard({ element }: ComponentRenderProps<AnyProps>) {
  const p = element.props as {
    order_id?: number; carrier?: string; tracking_no?: string; status?: string; note?: string;
  };
  return (
    <div style={{ ...panelStyle, border: "1px solid rgba(148,190,180,.4)" }}>
      <div style={{ ...ptStyle, color: "#94beb4" }}>📦 物流卡 · 订单 #{p.order_id ?? "—"}</div>
      <div style={{ fontSize: 12.5, lineHeight: 2.1, color: "#e8f0ec" }}>
        状态：<b style={{ color: "#9fd6c0" }}>{p.status ?? "已发货"}</b> · 承运：{p.carrier ?? "—"}
        <br />
        运单号：<code style={{ background: "rgba(255,255,255,.08)", padding: "1px 6px", borderRadius: 4, color: "#ffc46a" }}>{p.tracking_no ?? "—"}</code>
        {p.note ? <div style={{ fontSize: 11.5, color: "#8aa196", marginTop: 6, lineHeight: 1.7 }}>{p.note}</div> : null}
      </div>
    </div>
  );
}

// —— 需求卡：买方访谈拼图结果（确认开找才比对）——
function BuyerBriefCard({ element, onAction }: ComponentRenderProps<AnyProps>) {
  const { what, usage, requirements = [], max_price, budget_open, qty, when, auto_pay } = element.props as {
    what?: string;
    usage?: string;
    requirements?: string[];
    max_price?: number;
    budget_open?: boolean;
    qty?: number;
    when?: string;
    auto_pay?: boolean;
  };
  const extra = [qty && qty > 1 ? `${qty} 个` : "", when || "", auto_pay ? "看好了直接付" : ""].filter(Boolean).join(" · ");
  return (
    <div style={{ ...panelStyle, border: "1px solid rgba(120,160,220,.45)" }}>
      <div style={{ ...ptStyle, color: "#7aa0dc" }}>🧭 需求卡 · 拼好了等你点头</div>
      <div style={{ fontFamily: "'Noto Serif SC',serif", fontSize: 16, fontWeight: 600, marginBottom: 6 }}>{what || "（未填）"}</div>
      <div style={{ fontSize: 12.5, lineHeight: 2.1, color: "#e8f0ec" }}>
        {budget_open ? (
          <>
            预算 <b style={{ color: "#c9bfa8" }}>开放</b>（成交前必经你拍板，我不越过）
          </>
        ) : (
          <>
            预算上限 <b style={{ color: "#cf6a5a" }}>¥{max_price ?? "—"}</b>（你的支付红线）
          </>
        )}
        {extra ? <span style={{ color: "#a89e8c" }}> · {extra}</span> : null}
      </div>
      {usage ? <div style={{ fontSize: 12, color: "#a9c6e8", lineHeight: 1.9 }}>用途：{usage}（按用途对规格找货）</div> : null}
      {(requirements as string[]).length > 0 ? (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11, color: "#6e6555", marginBottom: 4 }}>硬性要求 · 我会逐条对照商品卡</div>
          {(requirements as string[]).map((r, i) => (
            <div key={i} style={{ fontSize: 12, color: "#c9bfa8", lineHeight: 1.9 }}>
              · {r}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: 11.5, color: "#6e6555", marginTop: 8 }}>暂无硬性要求——有的话现在补，开找后就按这张卡比对。</div>
      )}
      <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
        <button
          style={{ flex: 1, border: "none", borderRadius: 10, padding: "10px 0", fontSize: 12.5, fontWeight: 600, background: "#7aa0dc", color: "#101b2a", cursor: "pointer" }}
          onClick={() => onAction?.({ action: "confirm", params: {} })}
        >
          确认开找
        </button>
      </div>
    </div>
  );
}

// —— 匹配卡：逐条命中/未命中的透明比对 ——
function MatchCard({ element }: ComponentRenderProps<AnyProps>) {
  const { what, candidates = [], note } = element.props as {
    what?: string;
    candidates?: Array<{ listing: string; item: string; direct: number; unit?: string; hits?: string[]; misses?: string[]; within_budget?: boolean; remote?: boolean }>;
    note?: string;
  };
  return (
    <div style={{ ...panelStyle, border: "1px solid rgba(255,196,106,.4)", maxWidth: 460 }}>
      <div style={{ ...ptStyle, color: "#c98a2d" }}>🔍 匹配卡 · {what} · 全市场逐条比对</div>
      {(candidates as Array<Record<string, unknown>>).length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#8aa196", lineHeight: 2 }}>问遍了全网，没有符合这张需求卡的——我不假装有货。</div>
      ) : (
        (candidates as Array<Record<string, unknown>>).map((c, i) => (
          <div key={i} style={{ borderTop: i ? "1px solid rgba(255,255,255,.06)" : "none", paddingTop: i ? 10 : 0, marginTop: i ? 10 : 0 }}>
            <div style={{ fontSize: 13, color: "#efe9dd", fontWeight: 600, lineHeight: 1.8 }}>
              {c.remote ? "🌐 " : ""}
              {String(c.item)} · 直订 <b style={{ color: Number(c.within_budget) ? "#3ecf95" : "#cf6a5a" }}>¥{String(c.direct)}</b>
              {c.unit ? ` / ${String(c.unit)}` : ""}
              {c.within_budget ? "" : <span style={{ fontSize: 11, color: "#cf6a5a", marginLeft: 6 }}>超红线 · 不会自动买</span>}
            </div>
            <div style={{ fontSize: 11.5, lineHeight: 2, marginTop: 3 }}>
              {(c.hits as string[] | undefined)?.length ? (
                <div style={{ color: "#3ecf95" }}>{(c.hits as string[]).map((h) => `✓ ${h}`).join("　")}</div>
              ) : null}
              {(c.misses as string[] | undefined)?.length ? (
                <div style={{ color: "#c98a2d" }}>{(c.misses as string[]).map((m) => `✗ ${m}`).join("　")}</div>
              ) : null}
            </div>
          </div>
        ))
      )}
      {note ? <div style={{ fontSize: 10.5, color: "#6e6555", marginTop: 10, lineHeight: 1.7 }}>{note}</div> : null}
    </div>
  );
}

// 注册表：业务组件 + TDesign 原子组件（Catalog 约束，LLM 只能生成目录内组件）
const marketRegistry: ComponentRegistry = createCustomRegistry({ SalesLedger, ApprovalCard, ListingDraft, ListingGrid, LogisticsCard, BuyerBriefCard, MatchCard });

// 聊天流里的 GenUI 卡片：spec 由服务端按目录生成，动作回传到会话
export function GenUICard({
  spec,
  handlers,
}: {
  spec: unknown;
  handlers: Record<string, (params: Record<string, unknown>) => void>;
}) {
  const stableHandlers = useMemo(() => handlers, [handlers]);
  return (
    <JsonRenderActivityRenderer
      activityType="json-render"
      messageId="genui"
      content={spec as never}
      registry={marketRegistry}
      actionHandlers={stableHandlers}
    />
  );
}
