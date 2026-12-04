import { prisma } from "@/lib/prisma";
import { getSettingNumber } from "@/lib/settings";

export type AttributionKind = "hold" | "visit" | "payment" | "sale";

/** Latest campaign that messaged this customer within the attribution window before `at`. */
export async function findAttributedCampaign(customerId: string, at = new Date()) {
  const days = await getSettingNumber("attributionDays", 14);
  const message = await prisma.messageLog.findFirst({
    where: {
      customerId,
      campaignId: { not: null },
      direction: "OUT",
      createdAt: { gte: new Date(at.getTime() - days * 86400000), lte: at },
    },
    orderBy: { createdAt: "desc" },
    select: { campaignId: true, createdAt: true },
  });
  return message?.campaignId ? { campaignId: message.campaignId, messagedAt: message.createdAt } : null;
}

/**
 * Credits a customer action to the campaign that last messaged them.
 * Walk-in visits only count when the customer has not already booked since that message,
 * so a booking followed by the visit is counted once.
 */
export async function attribute(customerId: string | null | undefined, kind: AttributionKind, amount = 0, at = new Date()) {
  if (!customerId) return null;
  const hit = await findAttributedCampaign(customerId, at);
  if (!hit) return null;

  if (kind === "visit") {
    const booked = await prisma.booking.count({ where: { customerId, createdAt: { gte: hit.messagedAt } } });
    if (booked > 0) return hit.campaignId;
  }

  const data =
    kind === "hold"
      ? { holdsCreated: { increment: 1 } }
      : kind === "visit"
        ? { visitsBooked: { increment: 1 } }
        : kind === "payment"
          ? { paymentsCount: { increment: 1 } }
          : { salesWithin14d: { increment: amount } };
  await prisma.campaign.update({ where: { id: hit.campaignId }, data });
  return hit.campaignId;
}

/** Booked visits count immediately, without the walk-in de-duplication above. */
export async function attributeBooking(customerId: string | null | undefined) {
  if (!customerId) return null;
  const hit = await findAttributedCampaign(customerId);
  if (!hit) return null;
  await prisma.campaign.update({ where: { id: hit.campaignId }, data: { visitsBooked: { increment: 1 } } });
  return hit.campaignId;
}
