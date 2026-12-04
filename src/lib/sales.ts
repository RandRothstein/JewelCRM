import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { refreshCustomerStage } from "@/lib/stages";
import { earnLoyaltyPoints, reverseLoyaltyPoints } from "@/lib/loyalty";
import { attribute } from "@/lib/attribution";
import { markOfferUsed } from "@/lib/offers";

export type SaleInput = {
  externalRef: string;
  amount?: number;
  customerId?: string | null;
  phone?: string | null;
  croUserId?: string | null;
  croEmail?: string | null;
  category?: string | null;
  productSku?: string | null;
  productSkus?: string[];
  weightGrams?: number;
  makingCharge?: number;
  stoneValue?: number;
  estimateId?: string | null;
  couponCode?: string | null;
  soldAt?: Date;
  source?: "IMPORT" | "ESTIMATE" | "MANUAL" | "NJM_SYNC";
  actorId?: string | null;
};

export type ReturnInput = {
  externalRef: string;
  returnOfRef: string;
  amount?: number;
  soldAt?: Date;
  source?: "IMPORT" | "MANUAL" | "NJM_SYNC";
  actorId?: string | null;
};

type Fail = { ok: false; status: number; error: string };

const monthOf = (d: Date) => d.toISOString().slice(0, 7);

/**
 * Applies a Jewel Master bill to the CRM: customer spend and stage, CRO target,
 * stock, estimate/link/hold conversion, loyalty points and campaign attribution.
 * Re-importing the same bill number is a no-op.
 */
export async function recordSale(input: SaleInput) {
  const externalRef = input.externalRef.trim();
  if (!externalRef) return { ok: false, status: 400, error: "Bill number is required" } as Fail;
  const existing = await prisma.saleImport.findUnique({ where: { externalRef } });
  if (existing) return { ok: true as const, created: false, sale: existing, pointsEarned: 0 };

  const estimate = input.estimateId
    ? await prisma.estimate.findUnique({ where: { id: input.estimateId }, include: { lines: true, visit: true } })
    : null;
  if (input.estimateId && !estimate) return { ok: false, status: 404, error: "Estimate not found" } as Fail;
  if (estimate && estimate.status === "CONVERTED") return { ok: false, status: 409, error: "Estimate is already billed" } as Fail;

  const customer = estimate
    ? await prisma.customer.findUnique({ where: { id: estimate.customerId } })
    : input.customerId
      ? await prisma.customer.findUnique({ where: { id: input.customerId } })
      : input.phone
        ? await prisma.customer.findUnique({ where: { phone: input.phone } })
        : null;

  const croUserId =
    input.croUserId ||
    (input.croEmail ? (await prisma.user.findUnique({ where: { email: input.croEmail } }))?.id : null) ||
    estimate?.visit?.assignedCroId ||
    null;

  const skus = [...new Set([...(input.productSkus || []), ...(input.productSku ? [input.productSku] : [])].map((s) => s.trim()).filter(Boolean))];
  const matchedProducts = skus.length ? await prisma.product.findMany({ where: { sku: { in: skus } } }) : [];
  const product = matchedProducts[0] || null;
  const productIds = matchedProducts.length
    ? matchedProducts.map((p) => p.id)
    : estimate
      ? estimate.lines.map((l) => l.productId).filter((id): id is string => Boolean(id))
      : [];

  const weightGrams = input.weightGrams || (estimate ? estimate.lines.reduce((s, l) => s + l.weightGrams, 0) : product?.weightGrams || 0);
  const makingCharge = input.makingCharge || (estimate ? estimate.lines.reduce((s, l) => s + l.makingCharge, 0) : product?.makingCharge || 0);
  const stoneValue = input.stoneValue || (estimate ? estimate.lines.reduce((s, l) => s + l.stoneValue, 0) : product?.stoneValue || 0);
  const amount = input.amount && input.amount > 0 ? input.amount : estimate?.total || 0;
  if (!(amount > 0)) return { ok: false, status: 400, error: "Amount must be positive" } as Fail;
  const soldAt = input.soldAt || new Date();

  const sale = await prisma.$transaction(async (tx) => {
    const created = await tx.saleImport.create({
      data: {
        externalRef,
        amount,
        customerId: customer?.id,
        croUserId,
        visitId: estimate?.visitId,
        category: input.category || product?.category || (estimate ? "Estimate" : "General"),
        productSku: input.productSku || skus[0] || null,
        weightGrams,
        makingCharge,
        stoneValue,
        estimateId: estimate?.id,
        couponCode: input.couponCode || null,
        source: input.source || (estimate ? "ESTIMATE" : "IMPORT"),
        soldAt,
      },
    });

    if (customer) {
      await tx.customer.update({
        where: { id: customer.id },
        data: { totalSpend: { increment: amount }, purchaseCount: { increment: 1 }, lastActivityAt: new Date() },
      });
    }
    if (croUserId) {
      await tx.target.updateMany({
        where: { userId: croUserId, month: monthOf(soldAt), metric: "Revenue" },
        data: { achieved: { increment: amount } },
      });
    }
    if (estimate) {
      await tx.estimate.update({
        where: { id: estimate.id },
        data: { status: "CONVERTED", convertedAt: new Date(), followupStop: true },
      });
      await tx.saleLink.updateMany({ where: { estimateId: estimate.id, convertedAt: null }, data: { convertedAt: new Date() } });
    }
    for (const productId of productIds) {
      const p = await tx.product.findUnique({ where: { id: productId } });
      if (!p) continue;
      const stockQty = Math.max(0, p.stockQty - 1);
      if (customer) {
        await tx.hold.updateMany({
          where: { productId, customerId: customer.id, status: "ACTIVE" },
          data: { status: "CONVERTED" },
        });
      }
      const otherHolds = await tx.hold.count({ where: { productId, status: "ACTIVE" } });
      await tx.product.update({ where: { id: productId }, data: { stockQty, available: stockQty > 0 && otherHolds === 0 } });
    }
    return created;
  });

  if (estimate?.offerCode) await markOfferUsed(estimate.offerCode);

  let pointsEarned = 0;
  if (customer) {
    const earned = await earnLoyaltyPoints({ customerId: customer.id, weightGrams, stoneValue, makingCharge, reference: externalRef });
    pointsEarned = earned?.points || 0;
  }
  const campaignId = customer ? await attribute(customer.id, "sale", amount, soldAt) : null;
  const updated = await prisma.saleImport.update({ where: { id: sale.id }, data: { pointsEarned, campaignId } });

  await auditLog("CREATE", "SaleImport", sale.id, input.actorId ?? null, {
    externalRef,
    amount,
    customerId: customer?.id,
    croUserId,
    estimateId: estimate?.id,
    pointsEarned,
    campaignId,
  });
  if (customer) await refreshCustomerStage(customer.id);
  return { ok: true as const, created: true, sale: updated, pointsEarned };
}

/**
 * Records a full or partial return against an earlier bill. The CRO's target for the
 * month the return is recorded is clawed back, points earned on the bill are reversed
 * pro rata, and the customer's spend is reduced.
 */
export async function recordReturn(input: ReturnInput) {
  const externalRef = input.externalRef.trim();
  if (!externalRef) return { ok: false, status: 400, error: "Return reference is required" } as Fail;
  if (await prisma.saleImport.findUnique({ where: { externalRef } })) {
    return { ok: false, status: 409, error: `Reference ${externalRef} is already recorded` } as Fail;
  }
  const original = await prisma.saleImport.findUnique({ where: { externalRef: input.returnOfRef } });
  if (!original || original.isReturn) return { ok: false, status: 404, error: `Original bill ${input.returnOfRef} not found` } as Fail;

  const previous = await prisma.saleImport.aggregate({ _sum: { amount: true }, where: { returnOfRef: original.externalRef } });
  const remaining = original.amount - (previous._sum.amount || 0);
  const amount = input.amount && input.amount > 0 ? input.amount : remaining;
  if (!(amount > 0) || amount > remaining + 0.001) {
    return { ok: false, status: 400, error: `Return amount must be between 1 and ${Math.round(remaining)}` } as Fail;
  }
  const fullReturn = Math.abs(amount - remaining) < 0.001;
  const share = amount / original.amount;
  const at = input.soldAt || new Date();

  const ret = await prisma.$transaction(async (tx) => {
    const created = await tx.saleImport.create({
      data: {
        externalRef,
        amount,
        isReturn: true,
        returnOfRef: original.externalRef,
        customerId: original.customerId,
        croUserId: original.croUserId,
        category: original.category,
        productSku: original.productSku,
        weightGrams: original.weightGrams * share,
        makingCharge: original.makingCharge * share,
        stoneValue: original.stoneValue * share,
        campaignId: original.campaignId,
        source: input.source || "MANUAL",
        soldAt: at,
      },
    });
    if (original.customerId) {
      const c = await tx.customer.findUnique({ where: { id: original.customerId } });
      if (c) {
        await tx.customer.update({
          where: { id: c.id },
          data: {
            totalSpend: Math.max(0, c.totalSpend - amount),
            purchaseCount: fullReturn ? Math.max(0, c.purchaseCount - 1) : c.purchaseCount,
          },
        });
      }
    }
    if (original.croUserId) {
      await tx.target.updateMany({
        where: { userId: original.croUserId, month: monthOf(at), metric: "Revenue" },
        data: { achieved: { decrement: amount } },
      });
    }
    if (original.campaignId) {
      await tx.campaign.update({ where: { id: original.campaignId }, data: { salesWithin14d: { decrement: amount } } });
    }
    if (original.productSku && fullReturn) {
      await tx.product.updateMany({ where: { sku: original.productSku }, data: { stockQty: { increment: 1 }, available: true } });
    }
    return created;
  });

  let pointsReversed = 0;
  if (original.customerId && original.pointsEarned > 0) {
    pointsReversed = await reverseLoyaltyPoints(original.customerId, Math.round(original.pointsEarned * share), externalRef);
  }
  await auditLog("RETURN", "SaleImport", ret.id, input.actorId ?? null, {
    returnOf: original.externalRef,
    amount,
    pointsReversed,
    clawedBackFrom: original.croUserId,
  });
  if (original.customerId) await refreshCustomerStage(original.customerId);
  return { ok: true as const, sale: ret, pointsReversed };
}
