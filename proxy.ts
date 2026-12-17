// 登录门（Next 16 proxy 约定）：主人侧页面 + 写操作 API 受保护
// 公开面：登录页、可分享的订单卡、宪法页、a2a 公开端口、买家 chat API（路由内自查 401）
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, readSession } from "./lib/auth";

const PROTECTED_PAGES = ["/", "/orders", "/settings", "/guest", "/m"];

const PROTECTED_APIS = [
  "/api/interview",
  "/api/orders",
  "/api/settings",
  "/api/approvals",
  "/api/pay/create",
  "/api/upload",
];

export function proxy(request: NextRequest) {
  const p = request.nextUrl.pathname;
  const isProtected =
    PROTECTED_PAGES.includes(p) ||
    PROTECTED_APIS.some((a) => p === a || p.startsWith(a + "/"));

  if (!isProtected) return NextResponse.next();

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (readSession(token)) return NextResponse.next();

  if (p.startsWith("/api/")) {
    return NextResponse.json({ error: "未登录或会话已过期" }, { status: 401 });
  }
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("next", p);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    "/",
    "/orders/:path*",
    "/settings/:path*",
    "/guest/:path*",
    "/m/:path*",
    "/api/interview/:path*",
    "/api/orders/:path*",
    "/api/settings/:path*",
    "/api/approvals/:path*",
    "/api/pay/create/:path*",
  ],
};
