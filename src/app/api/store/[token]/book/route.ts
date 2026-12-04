import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { resolveStoreToken, customerForStore } from "@/lib/store";
import { badRequest, parseDate } from "@/lib/api";
import { attributeBooking } from "@/lib/attribution";
import { notifyRoles } from "@/lib/notify";

/** Public endpoint: a store visitor asks for a showroom visit; staff confirm the time on the Bookings page. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const store = await resolveStoreToken(token);
  if (!store) return badRequest("Invalid store link", 404);
  if (store.kind === "expired") return badRequest("This store link has expired", 410);

  const b = await req.json().catch(() => ({}));
  const scheduledAt = parseDate(b.scheduledAt);
  if (!scheduledAt) return badRequest("Choose a date and time");
  if (scheduledAt.getTime() < Date.now() + 30 * 60000) return badRequest("Choose a time at least 30 minutes from now");
  if (scheduledAt.getTime() > Date.now() + 60 * 86400000) return badRequest("Bookings can be made up to 60 days ahead");

  const who = await customerForStore(store, b);
  if (!who.ok) return badRequest(`${who.error} to book a visit`);
  const customer = await prisma.customer.findUniqueOrThrow({ where: { id: who.customerId } });
  const productIds = b.productId ? [String(b.productId)] : [];

  const booking = await prisma.booking.create({
    data: {
      customerId: customer.id,
      guestName: customer.name,
      phone: customer.phone,
      scheduledAt,
      purpose: b.note ? String(b.note).slice(0, 300) : "Requested from online store",
      productIds: JSON.stringify(productIds),
      status: "REQUESTED",
      source: "STORE",
    },
  });
  await attributeBooking(customer.id);
  await notifyRoles(["MANAGER", "GREETER"], {
    title: "Visit requested from the online store",
    body: `${customer.name} (${customer.phone}) · ${scheduledAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`,
    link: "/bookings",
  });
  await auditLog("CREATE", "Booking", booking.id, null, { source: "STORE", scheduledAt });
  return NextResponse.json({ id: booking.id, scheduledAt: booking.scheduledAt, status: booking.status }, { status: 201 });
}
