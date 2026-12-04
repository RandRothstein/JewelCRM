import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { sendWhatsApp, logInboundWhatsApp } from "@/lib/adapters/whatsapp";
import { createHold } from "@/lib/holds";
import { personalStoreUrl } from "@/lib/store";
import { refreshCustomerStage } from "@/lib/stages";
import { attributeBooking } from "@/lib/attribution";
import { notifyUser, notifyRoles, alertOnFeedback } from "@/lib/notify";

export type BotAction = "HOLD" | "BOOK" | "STOP" | "START" | "NPS" | "MENU";

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function toE164(from: string) {
  const s = from.trim();
  return s.startsWith("+") ? s : `+${s.replace(/\D/g, "")}`;
}

function classify(text: string): { action: BotAction; score?: number } {
  const t = text.trim().toUpperCase();
  const first = t.split(/\s+/)[0] || "";
  if (["STOP", "UNSUBSCRIBE", "OPTOUT"].includes(first)) return { action: "STOP" };
  if (["START", "SUBSCRIBE"].includes(first)) return { action: "START" };
  if (first.startsWith("HOLD")) return { action: "HOLD" };
  if (first.startsWith("BOOK")) return { action: "BOOK" };
  if (/^(10|[0-9])$/.test(first)) return { action: "NPS", score: Number(first) };
  return { action: "MENU" };
}

/** Picks the piece the customer most recently got an estimate for, falling back to what they viewed. */
async function pieceToHold(customerId: string) {
  const estimate = await prisma.estimate.findFirst({
    where: { customerId, status: "OPEN" },
    include: { lines: true },
    orderBy: { createdAt: "desc" },
  });
  const fromEstimate = estimate?.lines.map((l) => l.productId).filter((id): id is string => Boolean(id)) || [];
  const visit = await prisma.visit.findFirst({ where: { customerId }, include: { items: true }, orderBy: { startedAt: "desc" } });
  const candidates = [...fromEstimate, ...(visit?.items.map((i) => i.productId) || [])];
  for (const id of candidates) {
    const p = await prisma.product.findUnique({ where: { id } });
    if (p && p.available && p.stockQty > 0) return p;
  }
  return null;
}

function nextSlot() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(11, 0, 0, 0);
  return d;
}

/**
 * Handles one inbound WhatsApp message: HOLD, BOOK, STOP/START, an NPS score 0-10,
 * or anything else (answered with the personal store link).
 */
export async function handleInbound(input: { from: string; text: string; providerRef?: string | null }) {
  const phone = toE164(input.from);
  let customer = await prisma.customer.findUnique({ where: { phone } });
  if (!customer) {
    customer = await prisma.customer.create({
      data: { name: `WhatsApp ${phone.slice(-4)}`, phone, source: "WHATSAPP", stage: "LEAD", whatsappOptIn: false },
    });
  }
  await logInboundWhatsApp({ from: phone, body: input.text, customerId: customer.id, providerRef: input.providerRef });
  await prisma.customer.update({ where: { id: customer.id }, data: { lastActivityAt: new Date() } });

  const { action, score } = classify(input.text);
  const reply = (body: string) => sendWhatsApp({ to: phone, customerId: customer.id, channel: "WHATSAPP_SESSION", body });
  let replyText = "";

  if (action === "STOP") {
    await prisma.customer.update({ where: { id: customer.id }, data: { whatsappOptIn: false } });
    await prisma.consent.create({ data: { customerId: customer.id, channel: "WHATSAPP", granted: false, source: "WHATSAPP_STOP" } });
    replyText = "You will no longer receive offers from us on WhatsApp. Reply START any time to subscribe again.";
  } else if (action === "START") {
    await prisma.customer.update({ where: { id: customer.id }, data: { whatsappOptIn: true } });
    await prisma.consent.create({ data: { customerId: customer.id, channel: "WHATSAPP", granted: true, source: "WHATSAPP_START" } });
    replyText = `Welcome back, ${customer.name}. You will receive our updates here. ${await personalStoreUrl(customer.id)}`;
  } else if (action === "HOLD") {
    const product = await pieceToHold(customer.id);
    if (!product) {
      replyText = `Please pick the piece you'd like to hold here: ${await personalStoreUrl(customer.id)}`;
    } else {
      const r = await createHold({ productId: product.id, customerId: customer.id, notes: "Requested on WhatsApp" });
      if (!r.ok) {
        replyText = `We couldn't hold ${product.name}: ${r.error}. Browse other pieces: ${await personalStoreUrl(customer.id)}`;
      } else {
        const until = r.hold.expiresAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
        replyText = `${product.name} is held for you at ${inr(r.hold.lockedPrice)} until ${until}.`;
        if (r.hold.depositAmount > 0 && r.depositPaymentUrl) replyText += ` A deposit of ${inr(r.hold.depositAmount)} confirms it: ${r.depositPaymentUrl}`;
      }
    }
  } else if (action === "BOOK") {
    const lastVisit = await prisma.visit.findFirst({ where: { customerId: customer.id }, orderBy: { startedAt: "desc" } });
    const booking = await prisma.booking.create({
      data: {
        customerId: customer.id,
        guestName: customer.name,
        phone,
        scheduledAt: nextSlot(),
        purpose: "Requested on WhatsApp",
        status: "REQUESTED",
        source: "WHATSAPP",
        assignedToId: lastVisit?.assignedCroId || null,
      },
    });
    await attributeBooking(customer.id);
    const payload = { title: "Visit requested on WhatsApp", body: `${customer.name} (${phone}) wants to visit. Confirm a time.`, link: "/bookings" };
    if (booking.assignedToId) await notifyUser(booking.assignedToId, { ...payload, whatsapp: true });
    else await notifyRoles(["MANAGER", "GREETER"], payload);
    replyText = "Thank you! Our team will confirm your visit time shortly.";
  } else if (action === "NPS") {
    const lastVisit = await prisma.visit.findFirst({
      where: { customerId: customer.id, feedbackRequestedAt: { gte: new Date(Date.now() - 7 * 86400000) } },
      orderBy: { feedbackRequestedAt: "desc" },
    });
    if (!lastVisit) {
      replyText = `Thanks for your message. Browse our collection: ${await personalStoreUrl(customer.id)}`;
    } else {
      const bridal = /bridal|wedding|engagement/i.test(`${lastVisit.reason || ""} ${lastVisit.purpose || ""}`);
      const fb = await prisma.feedback.create({ data: { customerId: customer.id, nps: score as number, bridal, source: "WHATSAPP" } });
      await alertOnFeedback(fb);
      replyText =
        (score as number) <= 6
          ? "Thank you for telling us. We're sorry we fell short — the owner will reach out to you personally."
          : "Thank you for your feedback! We look forward to seeing you again.";
    }
  } else {
    replyText = `Hi ${customer.name}! Reply HOLD to reserve your piece for 24 hours, BOOK to plan a visit, or browse: ${await personalStoreUrl(customer.id)}`;
  }

  await reply(replyText);
  await auditLog("WHATSAPP_INBOUND", "Customer", customer.id, null, { action, text: input.text.slice(0, 200) });
  await refreshCustomerStage(customer.id);
  return { action, customerId: customer.id, reply: replyText };
}
