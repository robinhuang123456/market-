import { NavShell } from "@/components/nav-shell";
import { SettingsForm } from "@/components/settings-form";
import { getSetting } from "@/lib/db";
import { myNodeId } from "@/lib/a2a";

// 设置：LLM 接入（可选）/ 主人画像 / 改密码 / 节点登记
export const dynamic = "force-dynamic";

export default function Settings() {
  const nodeId = myNodeId();
  const llm = {
    base: getSetting("llm_base_url"),
    model: getSetting("llm_model"),
    hasKey: Boolean(getSetting("llm_api_key")),
  };
  const peers = getSetting("registry_hint") ?? "";

  return (
    <NavShell current="/settings">
      <div className="page-title">设置</div>
      <div className="page-sub">节点身份 {nodeId} —— 同一份宪法，跑在你自己的数据上。</div>
      <SettingsForm
        initial={{
          llm_base_url: llm.base,
          llm_model: llm.model,
          has_key: llm.hasKey,
          alipay_app_id: getSetting("alipay_app_id"),
          alipay_gateway: getSetting("alipay_gateway"),
          alipay_ready: Boolean(getSetting("alipay_app_id") && getSetting("alipay_private_key") && getSetting("alipay_public_key")),
          tavily_ready: Boolean(getSetting("tavily_api_key")),
          kdniao_ready: Boolean(getSetting("kdniao_api_key") && getSetting("kdniao_ebusiness_id")),
          peers,
        }}
      />
    </NavShell>
  );
}
