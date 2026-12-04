import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { getSetting, getSettingNumber } from "@/lib/settings";
import { sendWhatsApp } from "@/lib/adapters/whatsapp";
import { processDueEstimateFollowups, expireHoldsAndRemind } from "@/lib/followups";
import { expireLoyaltyPoints } from "@/lib/loyalty";
import { notifyUser } from "@/lib/notify";

const when = (d: Date) => d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Day-before and shortly-before reminders for confirmed bookings, to the guest and the assigned staff member. */
export async function sendBookingReminders(now = new Date()) {
  const hoursBefore = await getSettingNumber("bookingReminderHours", 1);
  const upcoming = await prisma.booking.findMany({
    where: {
      status: "CONFIRMED",
      scheduledAt: { gt: now, lte: new Date(now.getTime() + 24 * 3600000) },
      OR: [{ remindedDay: false }, { remindedHour: false }],
    },
  });
  let sent = 0;
  for (const b of upcoming) {
    const hoursLeft = (b.scheduledAt.getTime() - now.getTime()) / 3600000;
    const dueHour = hoursLeft <= hoursBefore && !b.remindedHour;
    const dueDay = !dueHour && !b.remindedDay;
    if (!dueHour && !dueDay) continue;
    await sendWhatsApp({
      to: b.phone,
      customerId: b.customerId || undefined,
      body: dueHour
        ? `Hi ${b.guestName}, see you soon — your visit is at ${b.scheduledAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} today.`
        : `Hi ${b.guestName}, a reminder of your visit on ${when(b.scheduledAt)}. Reply BOOK if you need another time.`,
    });
    if (b.assignedToId) {
      await notifyUser(b.assignedToId, { title: dueHour ? "Booking starting soon" : "Booking tomorrow", body: `${b.guestName} · ${when(b.scheduledAt)}`, link: "/bookings" });
    }
    await prisma.booking.update({ where: { id: b.id }, data: dueHour ? { remindedHour: true, remindedDay: true } : { remindedDay: true } });
    sent += 1;
  }
  return sent;
}

/** Asks opted-in customers for an NPS score a few hours after their visit ends; replies are handled by the WhatsApp bot. */
export async function sendNpsRequests(now = new Date()) {
  const delayH = await getSettingNumber("npsDelayHours", 2);
  const storeName = await getSetting("storeName", "our showroom");
  const visits = await prisma.visit.findMany({
    where: {
      feedbackRequestedAt: null,
      outcome: { not: "LEFT" },
      endedAt: { lte: new Date(now.getTime() - delayH * 3600000), gte: new Date(now.getTime() - 3 * 86400000) },
      customer: { whatsappOptIn: true },
    },
    include: { customer: true },
  });
  for (const v of visits) {
    await sendWhatsApp({
      to: v.customer.phone,
      customerId: v.customerId,
      body: `Thank you for visiting ${storeName}, ${v.customer.name}. How likely are you to recommend us to a friend? Reply with a number from 0 to 10.`,
    });
    await prisma.visit.update({ where: { id: v.id }, data: { feedbackRequestedAt: new Date() } });
  }
  return visits.length;
}

/** Notifies staff of shifts starting within a day that they have not been told about yet. */
export async function notifyUpcomingShifts(now = new Date()) {
  const shifts = await prisma.staffShift.findMany({
    where: { notifiedAt: null, plannedStart: { gt: now, lte: new Date(now.getTime() + 24 * 3600000) } },
    include: { rack: true },
  });
  for (const s of shifts) {
    await notifyUser(s.userId, {
      title: "Upcoming shift",
      body: `${when(s.plannedStart)}–${s.plannedEnd.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}${s.task ? ` · ${s.task}` : ""}${s.rack ? ` · ${s.rack.name}` : ""}`,
      link: "/shifts",
      whatsapp: true,
    });
    await prisma.staffShift.update({ where: { id: s.id }, data: { notifiedAt: new Date() } });
  }
  return shifts.length;
}

/** Customers with purchases and no activity for `lapsedDays` move to LAPSED. */
export async function markLapsedCustomers(now = new Date()) {
  const lapsedDays = await getSettingNumber("lapsedDays", 180);
  const r = await prisma.customer.updateMany({
    where: { purchaseCount: { gt: 0 }, stage: { not: "LAPSED" }, lastActivityAt: { lt: new Date(now.getTime() - lapsedDays * 86400000) } },
    data: { stage: "LAPSED" },
  });
  return r.count;
}

export async function expireCoupons(now = new Date()) {
  const r = await prisma.coupon.updateMany({ where: { status: "ACTIVE", expiresAt: { lt: now } }, data: { status: "EXPIRED" } });
  return r.count;
}

export async function runAllJobs(actorId: string | null = null) {
  const now = new Date();
  const followups = await processDueEstimateFollowups();
  const holds = await expireHoldsAndRemind();
  const summary = {
    followupsSent: followups.length,
    holdsExpired: holds.expired,
    holdRemindersSent: holds.reminded,
    bookingRemindersSent: await sendBookingReminders(now),
    npsRequestsSent: await sendNpsRequests(now),
    shiftNotices: await notifyUpcomingShifts(now),
    loyaltyAccountsExpired: await expireLoyaltyPoints(now),
    couponsExpired: await expireCoupons(now),
    customersLapsed: await markLapsedCustomers(now),
  };
  await auditLog("RUN_JOB", "Jobs", null, actorId, summary);
  return summary;
}
