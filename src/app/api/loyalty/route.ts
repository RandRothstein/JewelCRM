import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { getSettingNumber } from "@/lib/settings";
import { redeemLoyaltyAgainstMaking } from "@/lib/loyalty";
import { requireSession, badRequest } from "@/lib/api";

const STAFF = ["OWNER", "MANAGER", "SUPPORT", "SALES_CRO"] as const;

export async function GET() {
  const auth = await requireSession([...STAFF]);
  if ("error" in auth) return auth.error;
  const accounts = await prisma.loyaltyAccount.findMany({
    include: {
      customer: { select: { id: true, name: true, phone: true } },
      coupons: { orderBy: { id: "desc" }, take: 5 },
      ledger: { orderBy: { createdAt: "desc" }, take: 5 },
    },
    orderBy: { points: "desc" },
  });
  const [pointValue, maxRedeemPct] = await Promise.all([
    getSettingNumber("loyaltyPointValueInr", 1),
    getSettingNumber("loyaltyMaxRedeemPct", 50),
  ]);
  const withQr = await Promise.all(
    accounts.map(async (a) => ({
      ...a,
      coupons: await Promise.all(
        a.coupons.map(async (c) => ({ ...c, qrDataUrl: c.qrPayload ? await QRCode.toDataURL(c.qrPayload, { margin: 1, width: 120 }) : null }))
      ),
    }))
  );
  return NextResponse.json({ accounts: withQr, pointValue, maxRedeemPct });
}

export async function POST(req: NextRequest) {
  const auth = await requireSession([...STAFF]);
  if ("error" in auth) return auth.error;
  const { session } = auth;
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "issue");

  if (action === "redeemCoupon") {
    const code = String(b.code || "").trim().toUpperCase().replace(/^JEWELCRM:\/\/COUPON\//, "");
    const billNo = String(b.billNo || "").trim();
    const makingCharge = Number(b.makingCharge);
    if (!code || !billNo) return badRequest("Coupon code and bill number are required");
    if (!(makingCharge > 0)) return badRequest("Making charge on the bill is required (coupons apply to making only)");
    const coupon = await prisma.coupon.findUnique({ where: { code } });
    if (!coupon) return badRequest("Coupon not found", 404);
    if (coupon.status !== "ACTIVE") return badRequest(`Coupon is ${coupon.status.toLowerCase()}`, 409);
    if (coupon.expiresAt && coupon.expiresAt < new Date()) {
      await prisma.coupon.update({ where: { id: coupon.id }, data: { status: "EXPIRED" } });
      return badRequest("Coupon has expired", 409);
    }
    if (coupon.value > makingCharge) return badRequest(`Coupon value ₹${coupon.value} is more than the making charge on this bill`);
    const used = await prisma.coupon.update({
      where: { id: coupon.id },
      data: { status: "USED", usedAt: new Date(), usedInBill: billNo },
    });
    await auditLog("REDEEM", "Coupon", coupon.id, session.userId, { billNo, value: coupon.value, makingCharge });
    return NextResponse.json(used);
  }

  if (action === "redeemPoints") {
    const billNo = String(b.billNo || "").trim();
    const makingCharge = Number(b.makingCharge);
    const points = Math.floor(Number(b.points));
    if (!b.customerId || !billNo) return badRequest("Customer and bill number are required");
    if (!(makingCharge > 0) || !(points > 0)) return badRequest("Making charge and points must be positive");
    try {
      const r = await redeemLoyaltyAgainstMaking(String(b.customerId), makingCharge, points, billNo);
      await auditLog("REDEEM_POINTS", "LoyaltyAccount", String(b.customerId), session.userId, { billNo, ...r });
      return NextResponse.json(r);
    } catch (e) {
      return badRequest((e as Error).message, 409);
    }
  }

  if (action !== "issue") return badRequest("Unknown action");

  const value = Number(b.value);
  if (!(value > 0)) return badRequest("Coupon value must be positive");
  const ownerAbove = await getSettingNumber("couponOwnerApprovalAbove", 50000);
  if (value > ownerAbove && session.role !== "OWNER") return badRequest(`Coupons above ₹${ownerAbove.toLocaleString("en-IN")} must be issued by the owner`, 403);

  let account = b.accountId ? await prisma.loyaltyAccount.findUnique({ where: { id: String(b.accountId) } }) : null;
  if (!account && b.customerId) {
    account = await prisma.loyaltyAccount.upsert({ where: { customerId: String(b.customerId) }, update: {}, create: { customerId: String(b.customerId) } });
  }
  if (!account) return badRequest("Loyalty account not found", 404);

  const days = Math.max(1, Number(b.expiresInDays) || 30);
  const code = `JC-${randomBytes(4).toString("hex").toUpperCase()}`;
  const coupon = await prisma.coupon.create({
    data: {
      accountId: account.id,
      customerId: account.customerId,
      code,
      qrPayload: `jewelcrm://coupon/${code}`,
      value,
      scopeJson: JSON.stringify({ appliesTo: "MAKING_CHARGE" }),
      expiresAt: new Date(Date.now() + days * 86400000),
    },
  });
  await auditLog("CREATE", "Coupon", coupon.id, session.userId, { accountId: account.id, value, code });
  return NextResponse.json(coupon, { status: 201 });
}
