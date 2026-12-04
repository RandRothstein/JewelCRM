import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { requireSession, badRequest, normalizePhone, parseDate } from "@/lib/api";
import { attributeBooking } from "@/lib/attribution";
import { sendWhatsApp } from "@/lib/adapters/whatsapp";
import { notifyUser } from "@/lib/notify";

const STATUSES = ["REQUESTED", "CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"];
const when = (d: Date) => d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export async function GET() {
  const auth = await requireSession(["GREETER", "SALES_CRO", "MANAGER", "OWNER", "SUPPORT"]);
  if ("error" in auth) return auth.error;
  const isSalesCro = auth.session.role === "SALES_CRO";
  const [bookings, users, products] = await Promise.all([
    prisma.booking.findMany({
      where: isSalesCro ? { assignedToId: auth.session.userId } : {},
      include: { customer: { select: { id: true, name: true, whatsappOptIn: true } }, assignedTo: { select: { name: true } } },
      orderBy: { scheduledAt: "asc" },
      take: 200,
    }),
    prisma.user.findMany({ where: { active: true, role: { in: ["SALES_CRO", "MANAGER", "OWNER"] } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.product.findMany({ select: { id: true, name: true, sku: true }, orderBy: { name: "asc" } }),
  ]);
  return NextResponse.json({ role: auth.session.role, bookings, users, products });
}

export async function POST(req: NextRequest) {
  const auth = await requireSession(["GREETER", "SALES_CRO", "MANAGER", "OWNER", "SUPPORT"]);
  if ("error" in auth) return auth.error;
  const { session } = auth;
  const b = await req.json().catch(() => ({}));

  if (b.action === "status") {
    const status = String(b.status || "");
    if (!STATUSES.includes(status)) return badRequest("Invalid status");
    const existing = await prisma.booking.findUnique({ where: { id: String(b.bookingId) }, include: { customer: true } });
    if (!existing) return badRequest("Booking not found", 404);
    if (session.role === "SALES_CRO" && existing.assignedToId !== session.userId) {
      return badRequest("You can only update bookings assigned to you", 403);
    }
    const scheduledAt = b.scheduledAt ? parseDate(b.scheduledAt) : null;
    if (b.scheduledAt && !scheduledAt) return badRequest("Invalid date and time");
    const updated = await prisma.booking.update({
      where: { id: existing.id },
      data: {
        status,
        ...(scheduledAt ? { scheduledAt, remindedDay: false, remindedHour: false } : {}),
        ...(b.assignedToId ? { assignedToId: String(b.assignedToId) } : {}),
      },
    });
    if (status === "CONFIRMED" && existing.status !== "CONFIRMED") {
      await sendWhatsApp({
        to: existing.phone,
        customerId: existing.customerId || undefined,
        body: `Hi ${existing.guestName}, your visit is confirmed for ${when(updated.scheduledAt)}. Reply BOOK if you need another time.`,
      });
      if (updated.assignedToId) {
        await notifyUser(updated.assignedToId, { title: "Booking confirmed", body: `${existing.guestName} · ${when(updated.scheduledAt)}`, link: "/bookings" });
      }
    }
    await auditLog("UPDATE", "Booking", updated.id, session.userId, { status, scheduledAt });
    return NextResponse.json(updated);
  }

  const guestName = String(b.guestName || "").trim();
  const phone = normalizePhone(b.phone);
  const scheduledAt = parseDate(b.scheduledAt);
  if (!guestName || phone.length < 8) return badRequest("Guest name and phone are required");
  if (!scheduledAt) return badRequest("A valid date and time is required");
  if (scheduledAt.getTime() < Date.now() - 5 * 60000) return badRequest("Booking time must be in the future");

  const customer = b.customerId
    ? await prisma.customer.findUnique({ where: { id: String(b.customerId) } })
    : await prisma.customer.findUnique({ where: { phone } });
  const productIds: string[] = Array.isArray(b.productIds) ? b.productIds.map(String) : b.productId ? [String(b.productId)] : [];

  const booking = await prisma.booking.create({
    data: {
      customerId: customer?.id,
      guestName,
      phone,
      scheduledAt,
      purpose: b.purpose ? String(b.purpose) : null,
      assignedToId: b.assignedToId || null,
      productIds: JSON.stringify(productIds),
      source: "STAFF",
    },
  });
  await attributeBooking(customer?.id);
  if (booking.assignedToId) {
    await notifyUser(booking.assignedToId, { title: "New booking", body: `${guestName} · ${when(scheduledAt)}${booking.purpose ? ` · ${booking.purpose}` : ""}`, link: "/bookings" });
  }
  await auditLog("CREATE", "Booking", booking.id, session.userId, { scheduledAt });
  return NextResponse.json(booking, { status: 201 });
}
