import { NextResponse } from "next/server";
import { dataDir, remoteStorage } from "@/lib/dataDir";
import fs from "node:fs";
import path from "node:path";

// 部署端上传文件读取：GET /api/files/<safe>
// 只服务数据目录 uploads/ 里的纯文件名（防路径穿越），公开只读——商品卡素材对访客可见
const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".json": "application/json",
};

export async function GET(_request: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  if (!/^[A-Za-z0-9._-]+$/.test(name) || name.includes("..")) {
    return NextResponse.json({ error: "文件名不合法" }, { status: 400 });
  }
  const dir = remoteStorage() ? path.join(dataDir(), "uploads") : path.join(process.cwd(), "public", "uploads");
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return NextResponse.json({ error: "文件不存在" }, { status: 404 });
  const ext = path.extname(name).toLowerCase();
  const buf = fs.readFileSync(file);
  return new NextResponse(new Uint8Array(buf), {
    headers: { "Content-Type": MIME[ext] ?? "application/octet-stream" },
  });
}
