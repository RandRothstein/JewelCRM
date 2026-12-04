import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { getSession, createSession } from "@/lib/auth";
import { auditLog } from "@/lib/audit";
import { sendWhatsApp, whatsappProvider } from "@/lib/adapters/whatsapp";
import { checkRateLimit, clearRateLimit, clientIp, recordRateLimitFailure } from "@/lib/rate-limit";

const OTP_WINDOW_MS = 10 * 60 * 1000;

/** Short-lived elevated access (15 minutes) to restricted customer data, confirmed by a code sent to the staff member's phone. */
export async function POST(req: NextRequest) {
  const s = await getSession();
  if (!s || s.pending2fa) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const rlKey = `otp:${clientIp(req.headers)}:${s.userId}`;
  const gate = checkRateLimit(rlKey, 5, OTP_WINDOW_MS);
  if (!gate.allowed) {
    return NextResponse.json({ error: "Too many OTP attempts. Please try again later." }, { status: 429 });
  }

  if (body.code) {
    const record = await prisma.otpAccessRequest.findFirst({
      where: { userId: s.userId, verifiedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!record || !(await bcrypt.compare(String(body.code), record.codeHash))) {
      const fails = recordRateLimitFailure(rlKey, OTP_WINDOW_MS);
      if (record && fails >= 3) {
        await prisma.otpAccessRequest.update({ where: { id: record.id }, data: { expiresAt: new Date() } });
      }
      return NextResponse.json({ error: "Invalid OTP" }, { status: 400 });
    }
    clearRateLimit(rlKey);
    await prisma.otpAccessRequest.update({ where: { id: record.id }, data: { verifiedAt: new Date() } });
    await createSession({ ...s, elevatedUntil: Date.now() + 15 * 60 * 1000 });
    await auditLog("ELEVATE", "User", s.userId, s.userId, { purpose: record.purpose, customerId: record.customerId });
    return NextResponse.json({ elevated: true, minutes: 15 });
  }

  const user = await prisma.user.findUniqueOrThrow({ where: { id: s.userId } });
  const code = String(Math.floor(100000 + Math.random() * 900000));
  await prisma.otpAccessRequest.create({
    data: {
      userId: s.userId,
      customerId: body.customerId,
      purpose: body.purpose || "CUSTOMER_RESTRICTED_VIEW",
      codeHash: await bcrypt.hash(code, 8),
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    },
  });
  if (user.phone) await sendWhatsApp({ to: user.phone, body: `Your JewelCRM access code is ${code}`, logBody: "Your JewelCRM access code is ******" });
  if (whatsappProvider() === "mock" || !user.phone) console.log(`[Access OTP for ${user.email}] ${code}`);
  return NextResponse.json({ sent: true, developmentCode: process.env.NODE_ENV === "development" ? code : undefined });
}
