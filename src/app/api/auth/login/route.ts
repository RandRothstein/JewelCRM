import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { createSession } from "@/lib/auth";
import { auditLog } from "@/lib/audit";
import { verifyTotp } from "@/lib/totp";
import { sendWhatsApp, whatsappProvider } from "@/lib/adapters/whatsapp";
import { checkRateLimit, clearRateLimit, clientIp, recordRateLimitFailure } from "@/lib/rate-limit";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const otp = body.otp ? String(body.otp).trim() : "";

  const rlKey = `login:${clientIp(req.headers)}:${email}`;
  const gate = checkRateLimit(rlKey, MAX_ATTEMPTS, WINDOW_MS);
  if (!gate.allowed) {
    return NextResponse.json(
      { error: `Too many failed attempts. Try again in ${Math.ceil(gate.retryAfterSec / 60)} minute(s).` },
      { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } }
    );
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.active) {
    recordRateLimitFailure(rlKey, WINDOW_MS);
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    recordRateLimitFailure(rlKey, WINDOW_MS);
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const needs2fa = user.totpEnabled || user.requires2fa || user.role === "OWNER" || user.role === "MANAGER";
  const method = user.totpEnabled ? "TOTP" : "CODE";
  const session = { userId: user.id, email: user.email, name: user.name, role: user.role };

  if (needs2fa && !otp) {
    if (method === "CODE") {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      await prisma.loginOtp.create({
        data: { userId: user.id, codeHash: await bcrypt.hash(code, 8), expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
      });
      if (user.phone) {
        await sendWhatsApp({
          to: user.phone,
          body: `Your JewelCRM sign-in code is ${code}. It expires in 10 minutes.`,
          logBody: "Your JewelCRM sign-in code is ******. It expires in 10 minutes.",
        });
      }
      if (whatsappProvider() === "mock" || !user.phone) console.log(`[2FA OTP for ${user.email}] ${code}`);
    }
    await createSession({ ...session, pending2fa: true });
    return NextResponse.json({ requiresOtp: true, method });
  }

  if (needs2fa && method === "TOTP") {
    if (!verifyTotp(user.totpSecret, otp)) {
      recordRateLimitFailure(rlKey, WINDOW_MS);
      await auditLog("LOGIN_FAILED", "User", user.id, user.id, { reason: "totp" });
      return NextResponse.json({ error: "Invalid authenticator code" }, { status: 401 });
    }
  } else if (needs2fa) {
    const latest = await prisma.loginOtp.findFirst({
      where: { userId: user.id, verifiedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!latest || !(await bcrypt.compare(otp, latest.codeHash))) {
      const fails = recordRateLimitFailure(rlKey, WINDOW_MS);
      if (latest && fails >= 3) {
        await prisma.loginOtp.update({ where: { id: latest.id }, data: { expiresAt: new Date() } });
      }
      await auditLog("LOGIN_FAILED", "User", user.id, user.id, { reason: "otp" });
      return NextResponse.json({ error: "Invalid or expired code" }, { status: 401 });
    }
    await prisma.loginOtp.update({ where: { id: latest.id }, data: { verifiedAt: new Date() } });
  }

  clearRateLimit(rlKey);
  await createSession(session);
  await auditLog("LOGIN", "User", user.id, user.id, { method: needs2fa ? method : "PASSWORD" });
  return NextResponse.json({ ok: true, role: user.role, name: user.name });
}
