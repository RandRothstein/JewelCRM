import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";
import type { Role } from "@prisma/client";
import { ROLE_NAV } from "@/lib/roles";
import { getJwtSecret } from "@/lib/secrets";

/** Paths that authenticate themselves (signature, shared key or cron secret) or are public pages. */
const SELF_AUTHENTICATED = [
  "/api/health",
  "/api/whatsapp/webhook",
  "/api/payments/webhook",
  "/api/payments/confirm",
  "/api/stock/scan",
  "/api/jobs/followups",
];
const MANAGEMENT_ONLY_PAGES = ["/settings/costs"];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const publicPaths =
    pathname === "/" ||
    pathname === "/login" ||
    pathname.startsWith("/store/") ||
    pathname.startsWith("/api/auth/login") ||
    pathname.startsWith("/api/auth/logout") ||
    pathname.startsWith("/api/store/") ||
    SELF_AUTHENTICATED.some((p) => pathname.startsWith(p)) ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/icons/") ||
    pathname === "/sw.js" ||
    pathname === "/offline.html" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/favicon.ico";

  if (publicPaths) return NextResponse.next();
  const token = req.cookies.get("jewelcrm_session")?.value;
  if (!token) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    return NextResponse.redirect(new URL("/login", req.url));
  }
  if (pathname.startsWith("/api/")) return NextResponse.next();

  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (payload.pending2fa) return NextResponse.redirect(new URL("/login", req.url));
    const role = payload.role as Role;
    const allowed = ROLE_NAV[role] || [];
    const permitted = allowed.some((p) => pathname === p || pathname.startsWith(`${p}/`));
    const managementOnly = MANAGEMENT_ONLY_PAGES.some((p) => pathname.startsWith(p)) && !["OWNER", "MANAGER", "SUPPORT"].includes(role);
    if (!permitted || managementOnly) return NextResponse.redirect(new URL(allowed[0] || "/login", req.url));
  } catch {
    const res = NextResponse.redirect(new URL("/login", req.url));
    res.cookies.delete("jewelcrm_session");
    return res;
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!favicon.ico).*)"] };
