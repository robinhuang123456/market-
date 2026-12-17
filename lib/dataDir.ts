import path from "node:path";

// 数据目录统一入口：
// - 本地：默认 cwd/data（与历史行为一致）
// - 部署端：run.sh 设 MARKET_DATA_DIR=绝对可写目录（如 ${TMPDIR}/market-data），
//   产物目录不可写，所有运行时写入必须落在这里
export function dataDir(): string {
  const env = process.env.MARKET_DATA_DIR;
  if (env && path.isAbsolute(env)) return env;
  return path.join(process.cwd(), env ?? "data");
}

// 远端模式：上传素材不再写 public/（产物不可写），改存数据目录并由 /api/files 读出
export function remoteStorage(): boolean {
  return !!(process.env.MARKET_DATA_DIR && path.isAbsolute(process.env.MARKET_DATA_DIR));
}
