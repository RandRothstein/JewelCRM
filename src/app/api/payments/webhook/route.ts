import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { markPaymentPaid, markPaymentStatus, verifyRazorpaySignature } from "@/lib/adapters/payments";

type RazorpayEvent = {
  event: string;
  payload?: {
    payment_link?: {
      entity?: {
        id?: string;
        amount?: number;
        amount_paid?: number;
      };
    };
  };
};

/** Razorpay webhook. Only a signed provider event marks a payment paid — never a customer screenshot. */
export async function POST(req: NextRequest) {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) return NextResponse.json({ error: "Webhook not configured (RAZORPAY_WEBHOOK_SECRET)" }, { status: 503 });
  const raw = await req.text();
  if (!verifyRazorpaySignature(raw, req.headers.get("x-razorpay-signature"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }
  let event: RazorpayEvent;
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const entity = event.payload?.payment_link?.entity;
  const linkId = entity?.id;
  if (!linkId) return NextResponse.json({ ok: true, ignored: event.event });

  if (event.event === "payment_link.paid") {
    const existing = await prisma.payment.findUnique({ where: { providerRef: linkId } });
    if (!existing) return NextResponse.json({ ok: false, error: "Payment not found" }, { status: 404 });
    const paidPaise = entity.amount_paid ?? entity.amount;
    if (typeof paidPaise === "number") {
      const expectedPaise = Math.round(existing.amount * 100);
      if (Math.abs(paidPaise - expectedPaise) > 100) {
        console.error(`[Razorpay webhook] Amount mismatch for ${linkId}: paid=${paidPaise}, expected=${expectedPaise}`);
        return NextResponse.json({ ok: false, error: "Amount mismatch" }, { status: 400 });
      }
    }
    const r = await markPaymentPaid(linkId, "RAZORPAY_WEBHOOK");
    return NextResponse.json({ ok: r.ok });
  }
  if (event.event === "payment_link.expired") await markPaymentStatus(linkId, "EXPIRED");
  if (event.event === "payment_link.cancelled") await markPaymentStatus(linkId, "CANCELLED");
  return NextResponse.json({ ok: true });
}
