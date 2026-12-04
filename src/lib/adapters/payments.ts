import { createHmac, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { appUrl } from "@/lib/store";
import { attribute } from "@/lib/attribution";
import { refreshCustomerStage } from "@/lib/stages";

export function verifyRazorpaySignature(raw: string, signature: string | null, secret = process.env.RAZORPAY_WEBHOOK_SECRET): boolean {
  if (!secret || !signature) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(raw).digest("hex"));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function paymentProvider(): "mock" | "razorpay" {
  return process.env.PAYMENT_PROVIDER === "razorpay" ? "razorpay" : "mock";
}

/** Razorpay Payment Links API; amounts are sent in paise. */
async function createRazorpayLink(input: { amount: number; purpose: string; name?: string; phone?: string; reference: string }) {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !secret) return { ok: false as const, error: "RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are required" };
  const callbackBase = process.env.APP_URL?.startsWith("https://") ? process.env.APP_URL.replace(/\/$/, "") : null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch("https://api.razorpay.com/v1/payment_links", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: Math.round(input.amount * 100),
        currency: "INR",
        description: input.purpose.slice(0, 2048),
        reference_id: input.reference,
        customer: { ...(input.name ? { name: input.name } : {}), ...(input.phone ? { contact: input.phone } : {}) },
        notify: { sms: false, email: false },
        reminder_enable: true,
        ...(callbackBase ? { callback_url: `${callbackBase}/`, callback_method: "get" } : {}),
        notes: { purpose: input.purpose },
      }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as { id?: string; short_url?: string; error?: { description?: string } };
    if (!res.ok || !data.id) return { ok: false as const, error: data.error?.description || `HTTP ${res.status}` };
    return { ok: true as const, id: data.id, url: data.short_url || null };
  } catch (e) {
    return { ok: false as const, error: (e as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

export async function createPaymentLink(input: {
  customerId?: string;
  amount: number;
  purpose: string;
  panRequired?: boolean;
}) {
  const reference = `jc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  if (paymentProvider() === "razorpay") {
    const customer = input.customerId ? await prisma.customer.findUnique({ where: { id: input.customerId } }) : null;
    const link = await createRazorpayLink({ amount: input.amount, purpose: input.purpose, name: customer?.name, phone: customer?.phone, reference });
    return prisma.payment.create({
      data: {
        customerId: input.customerId,
        amount: input.amount,
        purpose: input.purpose,
        status: link.ok ? "PENDING" : "FAILED",
        providerRef: link.ok ? link.id : reference,
        paymentUrl: link.ok ? link.url : null,
        panCollected: !input.panRequired,
      },
    });
  }

  const providerRef = `pay_mock_${reference}`;
  return prisma.payment.create({
    data: {
      customerId: input.customerId,
      amount: input.amount,
      purpose: input.purpose,
      status: "PENDING",
      providerRef,
      paymentUrl: appUrl(`/api/payments/confirm?ref=${providerRef}`),
      panCollected: !input.panRequired,
    },
  });
}

/**
 * Marks a payment paid exactly once (from the provider webhook, or the mock confirm page),
 * then records hold deposits and campaign attribution.
 */
export async function markPaymentPaid(providerRef: string, via: string) {
  const existing = await prisma.payment.findUnique({ where: { providerRef } });
  if (!existing) return { ok: false as const, status: 404, error: "Payment not found" };
  if (existing.status === "PAID") return { ok: true as const, alreadyPaid: true, payment: existing };
  const payment = await prisma.payment.update({ where: { id: existing.id }, data: { status: "PAID", confirmedAt: new Date() } });

  if (payment.purpose.startsWith("HOLD_DEPOSIT:")) {
    const holdId = payment.purpose.slice("HOLD_DEPOSIT:".length);
    await prisma.hold.updateMany({ where: { id: holdId }, data: { depositPaidAt: new Date() } });
  }
  const campaignId = await attribute(payment.customerId, "payment");
  await auditLog("CONFIRM", "Payment", payment.id, null, { amount: payment.amount, purpose: payment.purpose, via, campaignId });
  if (payment.customerId) await refreshCustomerStage(payment.customerId);
  return { ok: true as const, alreadyPaid: false, payment };
}

export async function markPaymentStatus(providerRef: string, status: "EXPIRED" | "CANCELLED" | "FAILED") {
  await prisma.payment.updateMany({ where: { providerRef, status: "PENDING" }, data: { status } });
}
