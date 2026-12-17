import { agentCard } from "@/lib/a2a";

// 官方 A2A 发现端点：https://<node>/.well-known/agent-card.json
export async function GET() {
  return Response.json(agentCard(), { headers: { "Access-Control-Allow-Origin": "*" } });
}
