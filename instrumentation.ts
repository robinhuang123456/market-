// Next.js 进程启动钩子：节点一开机就自动入网——
// 种子引导（设置页配的入口）→ 立即巡一轮 → 每 10 分钟心跳 + 传染发现新节点。
// 没有中心目录（宪法）：种子只是入口，之后全靠节点互相传染。
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { bootstrapDiscovery } = await import("./lib/a2a");
    bootstrapDiscovery();
  }
}
