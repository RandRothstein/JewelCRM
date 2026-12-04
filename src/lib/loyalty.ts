import { prisma } from "@/lib/prisma";
import { getSettingNumber } from "@/lib/settings";

export async function earnLoyaltyPoints(input: {
  customerId: string;
  weightGrams: number;
  stoneValue: number;
  makingCharge: number;
  reference?: string;
}) {
  const perGram = await getSettingNumber("loyaltyPointsPerGram", 10);
  const perDiamond = await getSettingNumber("loyaltyPointsPerDiamondValue", 0.01);
  const perMaking = await getSettingNumber("loyaltyPointsPerMaking", 0.005);
  const expiryDays = await getSettingNumber("loyaltyExpiryDays", 365);
  const points = Math.floor(
    input.weightGrams * perGram + input.stoneValue * perDiamond + input.makingCharge * perMaking
  );
  if (points <= 0) return null;

  const account = await prisma.loyaltyAccount.upsert({
    where: { customerId: input.customerId },
    update: {
      points: { increment: points },
      expiresAt: new Date(Date.now() + expiryDays * 86400000),
    },
    create: {
      customerId: input.customerId,
      points,
      expiresAt: new Date(Date.now() + expiryDays * 86400000),
    },
  });
  await prisma.loyaltyLedger.create({
    data: { accountId: account.id, points, reason: "PURCHASE", reference: input.reference },
  });
  return { account, points };
}

/** Takes back points earned on a returned bill; never drives the balance below zero. */
export async function reverseLoyaltyPoints(customerId: string, points: number, reference?: string) {
  if (points <= 0) return 0;
  const account = await prisma.loyaltyAccount.findUnique({ where: { customerId } });
  if (!account) return 0;
  const take = Math.min(points, account.points);
  if (take <= 0) return 0;
  await prisma.loyaltyAccount.update({ where: { id: account.id }, data: { points: { decrement: take } } });
  await prisma.loyaltyLedger.create({ data: { accountId: account.id, points: -take, reason: "RETURN_REVERSAL", reference } });
  return take;
}

export async function redeemLoyaltyAgainstMaking(customerId: string, makingCharge: number, pointsToUse: number, reference?: string) {
  const maxPct = await getSettingNumber("loyaltyMaxRedeemPct", 50);
  const pointValue = await getSettingNumber("loyaltyPointValueInr", 1);
  const account = await prisma.loyaltyAccount.findUnique({ where: { customerId } });
  if (!account) throw new Error("No loyalty account");
  if (account.expiresAt && account.expiresAt < new Date()) throw new Error("Points have expired");
  const maxInr = makingCharge * (maxPct / 100);
  const requestedInr = pointsToUse * pointValue;
  const redeemInr = Math.min(maxInr, requestedInr, account.points * pointValue);
  const redeemPoints = Math.floor(redeemInr / pointValue);
  if (redeemPoints <= 0) throw new Error("Nothing to redeem for this bill");
  await prisma.loyaltyAccount.update({
    where: { id: account.id },
    data: { points: { decrement: redeemPoints } },
  });
  await prisma.loyaltyLedger.create({
    data: { accountId: account.id, points: -redeemPoints, reason: "REDEEM_MAKING", reference },
  });
  return { redeemPoints, redeemInr: redeemPoints * pointValue, maxInr };
}

/** Zeroes balances whose expiry date has passed. */
export async function expireLoyaltyPoints(now = new Date()) {
  const due = await prisma.loyaltyAccount.findMany({ where: { points: { gt: 0 }, expiresAt: { lt: now } } });
  for (const a of due) {
    await prisma.loyaltyLedger.create({ data: { accountId: a.id, points: -a.points, reason: "EXPIRED" } });
    await prisma.loyaltyAccount.update({ where: { id: a.id }, data: { points: 0 } });
  }
  return due.length;
}
