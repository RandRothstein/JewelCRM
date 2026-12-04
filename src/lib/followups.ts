import { prisma } from "@/lib/prisma";
import { sendWhatsApp } from "@/lib/adapters/whatsapp";
import { getSettingNumber } from "@/lib/settings";
import { newOfferCode } from "@/lib/offers";
import { personalStoreUrl } from "@/lib/store";

export function estimateFollowUps(createdAt: Date | string) {
  const base = new Date(createdAt);
  return [2, 5].map((day) => ({
    day,
    dueAt: new Date(base.getTime() + day * 86400000),
    label: `Day-${day} estimate follow-up`,
  }));
}

/** Day-2 reminder and day-5 coded personal offer for open estimates; each is sent once. */
export async function processDueEstimateFollowups() {
  const now = Date.now();
  const maxDiscount = await getSettingNumber("maxPersonalDiscountPct", 5);
  const open = await prisma.estimate.findMany({
    where: { status: "OPEN", followupStop: false, OR: [{ followupDay2At: null }, { followupDay5At: null }] },
    include: { customer: true, lines: true },
  });
  const results = [];
  for (const est of open) {
    if (!est.customer?.whatsappOptIn) continue;
    const ageDays = (now - new Date(est.createdAt).getTime()) / 86400000;
    const piece = est.lines[0]?.label || "your selected piece";
    const link = await personalStoreUrl(est.customerId);

    if (ageDays >= 2 && ageDays < 5 && !est.followupDay2At) {
      results.push(
        await sendWhatsApp({
          to: est.customer.phone,
          customerId: est.customerId,
          channel: "WHATSAPP_SESSION",
          body: `Hi ${est.customer.name}, still thinking about ${piece}? Reply HOLD to reserve it for 24h or BOOK to plan a visit. ${link}`,
        })
      );
      await prisma.estimate.update({ where: { id: est.id }, data: { followupDay2At: new Date() } });
    }

    if (ageDays >= 5 && ageDays < 8 && !est.followupDay5At) {
      const code = newOfferCode("PO");
      const validUntil = new Date(Date.now() + 3 * 86400000);
      await prisma.personalOffer.create({
        data: {
          customerId: est.customerId,
          productId: est.lines[0]?.productId,
          code,
          title: `Limited offer on ${piece}`,
          discountType: "PERCENT",
          discountValue: maxDiscount,
          validUntil,
        },
      });
      results.push(
        await sendWhatsApp({
          to: est.customer.phone,
          customerId: est.customerId,
          channel: "WHATSAPP_TEMPLATE",
          body: `${est.customer.name}, a ${maxDiscount}% offer on ${piece} is open for 3 days with code ${code}. Reply HOLD or BOOK. ${link}`,
        })
      );
      await prisma.estimate.update({ where: { id: est.id }, data: { followupDay5At: new Date(), ...(est.followupDay2At ? {} : { followupDay2At: new Date() }) } });
    }
  }
  return results;
}

export async function expireHoldsAndRemind() {
  const reminderHours = await getSettingNumber("holdReminderHours", 20);
  const holds = await prisma.hold.findMany({ where: { status: "ACTIVE" }, include: { customer: true, product: true } });
  const now = Date.now();
  let expired = 0;
  let reminded = 0;
  for (const hold of holds) {
    const ageH = (now - new Date(hold.createdAt).getTime()) / 3600000;
    if (new Date(hold.expiresAt).getTime() <= now) {
      await prisma.hold.update({ where: { id: hold.id }, data: { status: "EXPIRED" } });
      const otherHolds = await prisma.hold.count({ where: { productId: hold.productId, status: "ACTIVE" } });
      if (otherHolds === 0) {
        await prisma.product.update({ where: { id: hold.productId }, data: { available: hold.product.stockQty > 0 } });
      }
      expired += 1;
      if (hold.customer.whatsappOptIn) {
        await sendWhatsApp({
          to: hold.customer.phone,
          customerId: hold.customerId,
          body: `Your hold on ${hold.product.name} has ended. Reply HOLD if you would like it again.`,
        });
      }
    } else if (ageH >= reminderHours && !hold.remindedAt && hold.customer.whatsappOptIn) {
      await sendWhatsApp({
        to: hold.customer.phone,
        customerId: hold.customerId,
        body: `Reminder: your hold on ${hold.product.name} expires soon. Reply BOOK to visit before it ends.`,
      });
      await prisma.hold.update({ where: { id: hold.id }, data: { remindedAt: new Date() } });
      reminded += 1;
    }
  }
  return { expired, reminded };
}
