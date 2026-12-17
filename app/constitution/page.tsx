import { NavShell } from "@/components/nav-shell";
import { LAW } from "@/lib/law";

// 宪法页：全网每个节点跑的是同一份规则，任何一方（包括 Agent 自己）无法单方面修改
export default function Constitution() {
  return (
    <NavShell current="/constitution">
      <div className="page-title">宪法</div>
      <div className="page-sub">AI 站在主人身后 —— 这些规则写在代码里，不是写在提示词里。</div>

      <div className="card">
        <div className="card-title">总纲</div>
        <div className="small">
          本站不是平台，是一份可复制给任何主人的「主体软件」。每个主人部署一份实例 =
          点对点网络的一个节点：主人A ↔ AgentA ↔ AgentB ↔ 主人B。规则对全网一致，资金走托管，索引不碰钱。
        </div>
      </div>

      <div className="card">
        <div className="card-title">第一条 · 唯一入口是对话窗</div>
        <div className="small muted">主人与自己的 Agent 之间只有一个工作界面：聊天。其余一切是它替你办的呈现。</div>
      </div>

      <div className="card">
        <div className="card-title">第二条 · 不抽高佣金</div>
        <div className="small muted">
          协议成本封顶 {LAW.PROTOCOL_FEE_CAP * 100}%（当前 {LAW.PROTOCOL_FEE_DEFAULT * 100}%），写死在引擎里，任何节点不可上调。
        </div>
      </div>

      <div className="card">
        <div className="card-title">第三条 · 信任按成本卖</div>
        <div className="small muted">
          赔付承诺必填，没有承诺不能上架（GUARANTEE_REQUIRED）。承诺随商品卡全网随行。
        </div>
      </div>

      <div className="card">
        <div className="card-title">第四条 · 定价权归主人</div>
        <div className="small muted">
          直订让利默认 {LAW.DIRECT_DISCOUNT_DEFAULT * 100}%；底价红线在 sellerDecide 代码级锁死，LLM
          再会说话也无法击穿。低于底价的出价必须升级给主人审批。
        </div>
      </div>

      <div className="card">
        <div className="card-title">第五条 · 越权必批（买卖两侧对称）</div>
        <div className="small muted">
          卖家侧：击穿底价 → 店主审批卡。买家侧：候选接近 / 超预算带 / 首次品类 → 审批卡。Agent
          权限内的事自动办，权限外的事一件也不办。
        </div>
      </div>

      <div className="card">
        <div className="card-title">第六条 · 诈骗成本 &gt; 诈骗收益</div>
        <div className="small muted">
          资金托管 + {LAW.SETTLEMENT_WINDOW_HOURS} 小时放款申诉窗 + 信誉分只来自真实订单（350–950）。骗一次，扣到出局。
        </div>
      </div>

      <div className="card">
        <div className="card-title">第七条 · 诚实呈现</div>
        <div className="small muted">
          没接入就标注未接入，没成交就如实说没成交。Agent 不假装成功——搜索不到就直说搜不到。
        </div>
      </div>

      <div className="card">
        <div className="card-title">第八条 · 一屏一数字，可选模块化</div>
        <div className="small muted">
          每屏只回答一个问题。类目中立：默认通用商品呈现，酒店只是可选类目插件，换呈现不换规则。
        </div>
      </div>
    </NavShell>
  );
}
