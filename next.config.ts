import type { NextConfig } from "next";

// standalone：自包含产物（含 server.js + 运行时依赖），供生产/部署环境直接 node 启动
// SQLite 驱动（node-sqlite3-wasm）用运行时 eval-require 加载，不参与打包追踪；
// 产物里的 node_modules/node-sqlite3-wasm 由部署 build.sh 显式拷入
const nextConfig: NextConfig = {
  output: "standalone",
};

export default nextConfig;
