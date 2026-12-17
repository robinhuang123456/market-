import { NextResponse } from "next/server";
import { ensureSeed } from "@/lib/db";
import { currentUser, verifyPassword, makeSession, SESSION_COOKIE, loginThrottled, loginFail, loginOk } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function POST(request: Request) {
  ensureSeed();
  const body = (await request.json()) as { password?: string };
  const pw = String(body.password ?? "");
  if (loginThrottled("login")) {
    return NextResponse.json({ error: "失败次数过多，15 分钟后再试" }, { status: 429 });
  }
  const db = getDb();
  const user = db.prepare("SELECT id, name, password_hash FROM users ORDER BY id LIMIT 1").get() as
    | { id: number; name: string; password_hash: string }
    | undefined;
  if (!user || !verifyPassword(pw, user.password_hash)) {
    loginFail("login");
    return NextResponse.json({ error: "密码不对" }, { status: 401 });
  }
  loginOk("login");
  const token = makeSession(user.id);
  return new NextResponse(JSON.stringify({ ok: true, name: user.name }), {
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; Max-Age=604800; SameSite=Lax`,
    },
  });
}

export async function GET(request: Request) {
  const u = currentUser(request);
  return NextResponse.json({ user: u });
}

export async function DELETE() {
  return new NextResponse(JSON.stringify({ ok: true }), {
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0`,
    },
  });
}
