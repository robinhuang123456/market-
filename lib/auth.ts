import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db";
import { dataDir } from "./dataDir";

// 登录门：scrypt 密码 + HMAC 会话 Cookie
const SECRET_FILE = path.join(dataDir(), ".auth-secret");

function secret(): string {
  try {
    return fs.readFileSync(SECRET_FILE, "utf8").trim();
  } catch {
    const s = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
    return s;
  }
}

export function hashPassword(pw: string, salt = "market-salt"): string {
  return crypto.scryptSync(pw, salt, 64).toString("hex");
}

export function verifyPassword(pw: string, hash: string): boolean {
  return crypto.timingSafeEqual(Buffer.from(hashPassword(pw)), Buffer.from(hash));
}

export function makeSession(userId: number, days = 7): string {
  const exp = Date.now() + days * 86400_000;
  const body = `${userId}.${exp}`;
  const sig = crypto.createHmac("sha256", secret()).update(body).digest("hex");
  return `${body}.${sig}`;
}

export function readSession(token: string | undefined): number | null {
  if (!token) return null;
  const [uid, exp, sig] = token.split(".");
  if (!uid || !exp || !sig) return null;
  const good = crypto.createHmac("sha256", secret()).update(`${uid}.${exp}`).digest("hex");
  if (sig !== good || Number(exp) < Date.now()) return null;
  return Number(uid);
}

export const SESSION_COOKIE = "mkt_session";

// 登录失败限速：5 次锁 15 分钟（内存级）
const fails = new Map<string, { n: number; until: number }>();
export function loginThrottled(key: string): boolean {
  const f = fails.get(key);
  return Boolean(f && f.until > Date.now());
}
export function loginFail(key: string) {
  const f = fails.get(key) ?? { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= 5) {
    f.until = Date.now() + 15 * 60_000;
    f.n = 0;
  }
  fails.set(key, f);
}
export function loginOk(key: string) {
  fails.delete(key);
}

export function currentUser(request: Request): { id: number; name: string; credit: number } | null {
  const cookie = request.headers.get("cookie") ?? "";
  const m = cookie.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
  const uid = readSession(m?.[1]);
  if (!uid) return null;
  const row = getDb().prepare("SELECT id, name, credit FROM users WHERE id = ?").get(uid) as
    | { id: number; name: string; credit: number }
    | undefined;
  return row ?? null;
}
