import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { requireSession, badRequest } from "@/lib/api";
import { encryptSecret, newTotpEnrollment, verifyTotp } from "@/lib/totp";

export async function GET() {
  const auth = await requireSession();
  if ("error" in auth) return auth.error;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.session.userId } });
  return NextResponse.json({ enabled: user.totpEnabled, pending: Boolean(user.totpSecret && !user.totpEnabled), phone: user.phone });
}

/** Authenticator-app 2FA: `setup` issues a secret and QR, `enable` and `disable` need a current code. */
export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if ("error" in auth) return auth.error;
  const { session } = auth;
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "");
  const user = await prisma.user.findUniqueOrThrow({ where: { id: session.userId } });

  if (action === "setup") {
    if (user.totpEnabled) return badRequest("Authenticator app is already enabled", 409);
    const enrollment = await newTotpEnrollment(user.email);
    await prisma.user.update({ where: { id: user.id }, data: { totpSecret: encryptSecret(enrollment.secret) } });
    return NextResponse.json({ qrDataUrl: enrollment.qrDataUrl, secret: enrollment.secret });
  }

  if (action === "enable") {
    if (!user.totpSecret) return badRequest("Start setup first");
    if (!verifyTotp(user.totpSecret, String(b.code || ""))) return badRequest("That code is not valid; check the time on your phone and try again");
    await prisma.user.update({ where: { id: user.id }, data: { totpEnabled: true } });
    await auditLog("ENABLE_TOTP", "User", user.id, user.id);
    return NextResponse.json({ enabled: true });
  }

  if (action === "disable") {
    if (!user.totpEnabled) return badRequest("Authenticator app is not enabled", 409);
    if (!verifyTotp(user.totpSecret, String(b.code || ""))) return badRequest("That code is not valid");
    await prisma.user.update({ where: { id: user.id }, data: { totpEnabled: false, totpSecret: null } });
    await auditLog("DISABLE_TOTP", "User", user.id, user.id);
    return NextResponse.json({ enabled: false });
  }

  return badRequest("Unknown action");
}
