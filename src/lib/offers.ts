import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { getSettingNumber } from "@/lib/settings";

export type OfferKind = "PERSONAL" | "CAMPAIGN";
export type ResolvedOffer = {
  kind: OfferKind;
  code: string;
  title: string;
  discountType: string;
  discountValue: number;
  maxDiscount: number | null;
  capPct: number;
};

export function newOfferCode(prefix: "PO" | "CMP") {
  return `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

export async function offerCaps() {
  const [staff, personal, campaign] = await Promise.all([
    getSettingNumber("maxStaffDiscountPct", 3),
    getSettingNumber("maxPersonalDiscountPct", 5),
    getSettingNumber("maxCampaignDiscountPct", 8),
  ]);
  return { staff, personal, campaign };
}

/** Finds a personal or campaign offer this customer is allowed to use right now. */
export async function resolveOffer(code: string, customerId: string): Promise<{ ok: true; offer: ResolvedOffer } | { ok: false; error: string }> {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return { ok: false, error: "Offer code is empty" };
  const caps = await offerCaps();
  const now = new Date();

  const personal = await prisma.personalOffer.findUnique({ where: { code: normalized } });
  if (personal) {
    if (personal.customerId !== customerId) return { ok: false, error: "This personal offer belongs to another customer" };
    if (!personal.active || personal.usedAt) return { ok: false, error: "This personal offer has already been used" };
    if (personal.validUntil < now) return { ok: false, error: "This personal offer has expired" };
    return {
      ok: true,
      offer: { kind: "PERSONAL", code: normalized, title: personal.title, discountType: personal.discountType, discountValue: personal.discountValue, maxDiscount: null, capPct: caps.personal },
    };
  }

  const campaignOffer = await prisma.offer.findUnique({ where: { code: normalized } });
  if (campaignOffer) {
    if (campaignOffer.validFrom > now || campaignOffer.validUntil < now) return { ok: false, error: "This campaign offer is not valid today" };
    const received = await prisma.messageLog.count({ where: { campaignId: campaignOffer.campaignId, customerId } });
    if (!received) return { ok: false, error: "This campaign offer was not sent to this customer" };
    const used = await prisma.estimate.count({ where: { customerId, offerCode: normalized, status: "CONVERTED" } });
    if (used) return { ok: false, error: "This customer has already used this campaign offer" };
    return {
      ok: true,
      offer: {
        kind: "CAMPAIGN",
        code: normalized,
        title: campaignOffer.title,
        discountType: campaignOffer.discountType,
        discountValue: campaignOffer.discountValue,
        maxDiscount: campaignOffer.maxDiscount,
        capPct: caps.campaign,
      },
    };
  }
  return { ok: false, error: "Offer code not found" };
}

/** Rupee discount for an offer, never above its cap percentage or its own maximum. */
export function offerDiscount(offer: ResolvedOffer, subtotal: number) {
  const capInr = (subtotal * offer.capPct) / 100;
  const raw = offer.discountType === "PERCENT" ? (subtotal * Math.min(offer.discountValue, offer.capPct)) / 100 : offer.discountValue;
  const limited = Math.min(raw, capInr, offer.maxDiscount ?? Infinity, subtotal);
  return Math.max(0, Math.round(limited));
}

/**
 * One offer per estimate: an offer code replaces any staff discount, and personal and
 * campaign offers never stack. Without a code, the staff discount is checked against its cap.
 */
export async function priceWithOffer(input: {
  customerId: string;
  subtotal: number;
  staffDiscount: number;
  offerCode?: string | null;
  privileged: boolean;
}): Promise<{ ok: true; discount: number; offerCode: string | null; offer: ResolvedOffer | null } | { ok: false; status: number; error: string }> {
  const caps = await offerCaps();
  if (input.offerCode && input.offerCode.trim()) {
    if (input.staffDiscount > 0) return { ok: false, status: 400, error: "Use either an offer code or a staff discount, not both" };
    const resolved = await resolveOffer(input.offerCode, input.customerId);
    if (!resolved.ok) return { ok: false, status: 400, error: resolved.error };
    return { ok: true, discount: offerDiscount(resolved.offer, input.subtotal), offerCode: resolved.offer.code, offer: resolved.offer };
  }
  if (input.staffDiscount > input.subtotal) return { ok: false, status: 400, error: "Discount cannot exceed subtotal" };
  if (!input.privileged && input.staffDiscount > (input.subtotal * caps.staff) / 100) {
    return { ok: false, status: 403, error: `Discount exceeds the ${caps.staff}% staff limit; ask a manager` };
  }
  return { ok: true, discount: input.staffDiscount, offerCode: null, offer: null };
}

/** Personal offers are single use; campaign offers are tracked per customer through converted estimates. */
export async function markOfferUsed(code: string) {
  await prisma.personalOffer.updateMany({ where: { code, usedAt: null }, data: { usedAt: new Date(), active: false } });
}
