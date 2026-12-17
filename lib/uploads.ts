import { getDb } from "./db";
import { dataDir, remoteStorage } from "./dataDir";
import fs from "node:fs";
import path from "node:path";

// ══════ 文件上传：主人给小市的素材（图/视频/文档）══════
// 诚实分工：文档（txt/md/csv/json）→ 读出内容喂给上架访谈；图片/视频 → 收下挂商品卡，
// 小市看不懂图里的信息就直说（视觉理解等接上支持视觉的模型 Key）。
// 本地：文件落在 public/uploads（Next 静态直出）；部署端：产物不可写，落数据目录，
// 由 GET /api/files/<safe> 读出（URL 形态随环境变化，库里存的是实际可访问 URL）。

const MAX_SIZE = 25 * 1024 * 1024; // 25MB
const UPLOAD_DIR = remoteStorage() ? path.join(dataDir(), "uploads") : path.join(process.cwd(), "public", "uploads");

export function ensureUploadsTable(): void {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,            -- image | video | doc
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      size INTEGER DEFAULT 0,
      extracted TEXT DEFAULT '',     -- 文档读出的文本
      ts INTEGER
    );
  `);
}

function kindOf(name: string, mime: string): "image" | "video" | "audio" | "doc" | null {
  const ext = path.extname(name).toLowerCase();
  if (mime.startsWith("image/") || [".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext)) return "image";
  // 音频优先于视频判断（浏览器录音是 audio/webm，扩展名同为 .webm）
  if (mime.startsWith("audio/") || [".wav", ".mp3", ".ogg", ".m4a"].includes(ext)) return "audio";
  if (mime.startsWith("video/") || [".mp4", ".mov"].includes(ext)) return "video";
  if (ext === ".webm") return mime.startsWith("video/") ? "video" : "audio"; // 录音/录屏共用扩展名，按 mime 分流
  if (mime.startsWith("text/") || [".txt", ".md", ".csv", ".json"].includes(ext)) return "doc";
  return null; // pdf/docx 等暂不解析，诚实拒收
}

export interface SavedUpload {
  id: number;
  kind: "image" | "video" | "audio" | "doc";
  name: string;
  url: string;
  size: number;
  extracted: string;
}

export async function saveUpload(userId: number, file: File): Promise<SavedUpload | { error: string }> {
  ensureUploadsTable();
  const kind = kindOf(file.name, file.type || "");
  if (!kind) return { error: "这个格式我还不会读——目前收：图片（jpg/png/webp/gif）、视频（mp4/mov）、语音（wav/mp3/ogg/m4a/webm 录音）、纯文本文档（txt/md/csv/json）。PDF/Word 马上接。" };
  if (file.size > MAX_SIZE) return { error: "文件超过 25MB，先压缩一下再给我。" };

  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const ext = path.extname(file.name).toLowerCase() || (kind === "image" ? ".jpg" : kind === "video" ? ".mp4" : kind === "audio" ? ".webm" : ".txt");
  const safe = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  fs.writeFileSync(path.join(UPLOAD_DIR, safe), buf);
  const url = remoteStorage() ? `/api/files/${safe}` : `/uploads/${safe}`;

  let extracted = "";
  if (kind === "doc") {
    try {
      const text = buf.toString("utf8");
      extracted = text.slice(0, 4000); // 读得出就喂给访谈；读不出（二进制）就直说
      if (/[\uFFFD]/.test(extracted.slice(0, 200))) extracted = "";
    } catch {
      extracted = "";
    }
  }

  const info = getDb()
    .prepare("INSERT INTO uploads (user_id, kind, name, url, size, extracted, ts) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(userId, kind, file.name.slice(0, 120), url, file.size, extracted, Date.now());

  return { id: Number(info.lastInsertRowid), kind, name: file.name, url, size: file.size, extracted };
}
