import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/api";

export type StoreContext =
  | { kind: "link"; customerId: string; customerName: string; estimateId: string; linkId: string }
  | { kind: "cart"; customerId: string | null; customerName: string | null }
  | { kind: "expired" }
  | null;

/** Public base URL used in WhatsApp messages and payment callbacks. */
export function appUrl(path = "") {
  const base = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  return `${base}${path}`;
}

/** Resolves a public store token (estimate SaleLink or StoreCart) into a context. */
export async function resolveStoreToken(token: string): Promise<StoreContext> {
  const link = await prisma.saleLink.findUnique({ where: { token }, include: { estimate: { include: { customer: true } } } });
  if (link) {
    if (link.expiresAt.getTime() < Date.now()) return { kind: "expired" };
    return {
      kind: "link",
      customerId: link.estimate.customerId,
      customerName: link.estimate.customer.name,
      estimateId: link.estimateId,
      linkId: link.id,
    };
  }
  const cart = await prisma.storeCart.findUnique({ where: { token } });
  if (cart) {
    if (cart.expiresAt.getTime() < Date.now()) return { kind: "expired" };
    const customer = cart.customerId ? await prisma.customer.findUnique({ where: { id: cart.customerId } }) : null;
    return { kind: "cart", customerId: customer?.id ?? null, customerName: customer?.name ?? null };
  }
  return null;
}

/**
 * The customer behind a store action: the link's own customer, or one found/created from the
 * name and phone the visitor typed (WhatsApp consent recorded when ticked).
 */
export async function customerForStore(
  store: Exclude<StoreContext, null | { kind: "expired" }>,
  input: { name?: unknown; phone?: unknown; whatsappConsent?: unknown }
): Promise<{ ok: true; customerId: string } | { ok: false; error: string }> {
  if (store.customerId) return { ok: true, customerId: store.customerId };
  const name = String(input.name || "").trim();
  const phone = normalizePhone(input.phone);
  if (!name || phone.length < 8) return { ok: false, error: "Name and phone are required" };
  const consent = Boolean(input.whatsappConsent);
  const existing = await prisma.customer.findUnique({ where: { phone } });
  const customer =
    existing ??
    (await prisma.customer.create({
      data: { name, phone, source: "ONLINE_STORE", whatsappOptIn: consent, stage: consent ? "PROSPECT" : "LEAD" },
    }));
  if (consent && !customer.whatsappOptIn) {
    await prisma.customer.update({ where: { id: customer.id }, data: { whatsappOptIn: true } });
  }
  if (consent && !existing?.whatsappOptIn) {
    await prisma.consent.create({ data: { customerId: customer.id, channel: "WHATSAPP", granted: true, source: "STORE_LINK" } });
  }
  return { ok: true, customerId: customer.id };
}

/** Reuses the customer's personal store link while it has a week left, otherwise issues a 30-day one. */
export async function personalStoreToken(customerId: string) {
  const existing = await prisma.storeCart.findFirst({
    where: { customerId, expiresAt: { gt: new Date(Date.now() + 7 * 86400000) } },
    orderBy: { expiresAt: "desc" },
  });
  if (existing) return existing.token;
  const cart = await prisma.storeCart.create({
    data: { token: randomBytes(12).toString("hex"), customerId, expiresAt: new Date(Date.now() + 30 * 86400000) },
  });
  return cart.token;
}

export async function personalStoreUrl(customerId: string) {
  return appUrl(`/store/${await personalStoreToken(customerId)}`);
}
