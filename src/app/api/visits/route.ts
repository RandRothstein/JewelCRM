import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { refreshCustomerStage } from "@/lib/stages";
import { getLatestRates, computeProductPrice } from "@/lib/rates";
import { requireSession, badRequest, normalizePhone, parseDate } from "@/lib/api";
import { priceWithOffer } from "@/lib/offers";
import { attribute } from "@/lib/attribution";
import { canSellOnFloor, canStartVisit } from "@/lib/roles";

const OUTCOMES = ["BOUGHT", "ESTIMATE", "BROWSE", "LEFT"] as const;

const visitInclude = {
  customer: true,
  greeter: { select: { id: true, name: true } },
  assignedCro: { select: { id: true, name: true } },
  items: { include: { product: true } },
  estimates: { include: { lines: true, saleLinks: true } },
} as const;

export async function GET(req: NextRequest) {
  const auth = await requireSession(["GREETER", "SALES_CRO", "MANAGER", "SUPPORT"]);
  if ("error" in auth) return auth.error;
  const status = req.nextUrl.searchParams.get("status") || "open";
  const isSalesCro = auth.session.role === "SALES_CRO";

  const now = new Date();
  const [visits, cros, products, rates, racks, activeShifts, openCounts] = await Promise.all([
    prisma.visit.findMany({
      where: {
        ...(status === "open" ? { endedAt: null } : {}),
        ...(isSalesCro ? { assignedCroId: auth.session.userId } : {}),
      },
      include: visitInclude,
      orderBy: { startedAt: "desc" },
      take: status === "open" ? 100 : 50,
    }),
    prisma.user.findMany({
      where: { role: "SALES_CRO", active: true },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.product.findMany({ where: { available: true, stockQty: { gt: 0 } }, orderBy: { name: "asc" } }),
    getLatestRates(),
    prisma.rack.findMany({ orderBy: { code: "asc" } }),
    prisma.staffShift.findMany({
      where: { plannedStart: { lte: now }, plannedEnd: { gte: now }, user: { role: "SALES_CRO", active: true } },
      include: { rack: true },
    }),
    prisma.visit.groupBy({
      by: ["assignedCroId"],
      where: { endedAt: null, assignedCroId: { not: null } },
      _count: true,
    }),
  ]);
  const shiftByCro = new Map(activeShifts.map((s) => [s.userId, s]));
  const loadByCro = new Map(openCounts.map((o) => [o.assignedCroId, o._count]));
  return NextResponse.json({
    role: auth.session.role,
    visits: visits.map((v) => ({
      ...v,
      estimates: v.estimates.map((e) => ({ ...e, saleLinks: e.saleLinks.map((l) => ({ token: l.token })) })),
    })),
    racks: racks.map((r) => ({ id: r.id, code: r.code, name: r.name, location: r.location })),
    cros: cros.map((c) => {
      const shift = shiftByCro.get(c.id);
      return {
        ...c,
        rackId: shift?.rackId ?? null,
        rackCode: shift?.rack?.code ?? null,
        rackName: shift?.rack?.name ?? null,
        openCount: loadByCro.get(c.id) ?? 0,
      };
    }),
    products: products.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      purity: p.purity,
      weightGrams: p.weightGrams,
      price: computeProductPrice(p, rates).price,
    })),
  });
}

async function pickCro(rackId?: string | null) {
  const cros = await prisma.user.findMany({ where: { role: "SALES_CRO", active: true } });
  if (!cros.length) return null;
  const now = new Date();
  const onShift = await prisma.staffShift.findMany({
    where: { userId: { in: cros.map((c) => c.id) }, plannedStart: { lte: now }, plannedEnd: { gte: now } },
  });
  const counterIds = rackId ? new Set(onShift.filter((s) => s.rackId === rackId).map((s) => s.userId)) : new Set<string>();
  const counterPool = rackId ? cros.filter((c) => counterIds.has(c.id)) : [];
  const shiftIds = new Set(onShift.map((s) => s.userId));
  const pool = cros.filter((c) => shiftIds.has(c.id));
  const candidates = counterPool.length ? counterPool : pool.length ? pool : cros;
  const open = await prisma.visit.groupBy({
    by: ["assignedCroId"],
    where: { endedAt: null, assignedCroId: { in: candidates.map((c) => c.id) } },
    _count: true,
  });
  const load = new Map(open.map((o) => [o.assignedCroId, o._count]));
  return [...candidates].sort((a, b) => (load.get(a.id) || 0) - (load.get(b.id) || 0))[0];
}

export async function POST(req: NextRequest) {
  const auth = await requireSession(["GREETER", "SALES_CRO", "MANAGER", "SUPPORT"]);
  if ("error" in auth) return auth.error;
  const { session } = auth;
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "start");

  if (action === "start") {
    if (!canStartVisit(session.role)) return badRequest("Only greeters or managers can start and assign visits", 403);
    const clientRef = body.clientRef ? String(body.clientRef).slice(0, 64) : null;
    if (clientRef) {
      const replay = await prisma.visit.findUnique({ where: { clientRef }, include: visitInclude });
      if (replay) return NextResponse.json({ visit: replay, returning: true, duplicate: true });
    }
    const offlineAt = parseDate(body.startedAt);
    const startedAt = offlineAt && offlineAt.getTime() <= Date.now() && offlineAt.getTime() > Date.now() - 86400000 ? offlineAt : new Date();
    const rawName = String(body.name || "").trim();
    const rawPhone = normalizePhone(body.phone);
    const hasDetails = Boolean(rawName && rawPhone.length >= 8);
    const tag = randomUUID().slice(0, 6).toUpperCase();
    const name = rawName || `Walk-in #${tag}`;
    const phone = hasDetails ? rawPhone : `WALKIN-${randomUUID().slice(0, 12)}`;
    const optIn = hasDetails && Boolean(body.whatsappConsent);

    const existing = hasDetails ? await prisma.customer.findUnique({ where: { phone } }) : null;
    const customer = existing
      ? await prisma.customer.update({
          where: { id: existing.id },
          data: { name: existing.name || name, lastActivityAt: new Date(), ...(optIn && !existing.whatsappOptIn ? { whatsappOptIn: true } : {}) },
        })
      : await prisma.customer.create({
          data: { name, phone, whatsappOptIn: optIn, source: "WALK_IN", stage: optIn ? "PROSPECT" : "LEAD" },
        });
    if (optIn && !existing?.whatsappOptIn) {
      await prisma.consent.create({ data: { customerId: customer.id, channel: "WHATSAPP", granted: true, source: "GREETER_DESK" } });
    }

    const openVisit = await prisma.visit.findFirst({ where: { customerId: customer.id, endedAt: null } });
    if (openVisit) return badRequest("This customer already has an open visit", 409);

    const rackId = body.rackId ? String(body.rackId) : null;
    let assignedCroId: string | null = body.assignedCroId ? String(body.assignedCroId) : null;
    if (!assignedCroId) assignedCroId = (await pickCro(rackId))?.id ?? null;

    const visit = await prisma.visit.create({
      data: {
        customerId: customer.id,
        greeterId: session.userId,
        staffId: session.userId,
        assignedCroId,
        clientRef,
        startedAt,
        reason: body.reason ? String(body.reason) : null,
        purpose: body.reason ? String(body.reason) : null,
      },
      include: visitInclude,
    });
    const campaignId = await attribute(customer.id, "visit");
    await auditLog("CREATE", "Visit", visit.id, session.userId, { customerId: customer.id, assignedCroId, rackId, returning: Boolean(existing), campaignId });
    await refreshCustomerStage(customer.id);
    return NextResponse.json({ visit, returning: Boolean(existing) }, { status: 201 });
  }

  const visitId = String(body.visitId || "");
  const visit = await prisma.visit.findUnique({ where: { id: visitId }, include: { items: true } });
  if (!visit) return badRequest("Visit not found", 404);

  if (!canSellOnFloor(session.role)) return badRequest("Only the assigned Sales CRO can perform floor selling actions", 403);
  if (session.role === "SALES_CRO" && visit.assignedCroId !== session.userId) {
    return badRequest("You can only manage visits assigned to you", 403);
  }

  if (action === "addProduct") {
    if (visit.endedAt) return badRequest("Visit already ended", 409);
    const productId = String(body.productId || "");
    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) return badRequest("Product not found", 404);
    if (visit.items.some((i) => i.productId === productId)) return badRequest("Product already added to this visit", 409);
    const item = await prisma.visitItem.create({
      data: { visitId, productId, interest: body.interest ? String(body.interest) : null },
    });
    await auditLog("CREATE", "VisitItem", item.id, session.userId, { visitId, productId });
    await refreshCustomerStage(visit.customerId);
    return NextResponse.json(item, { status: 201 });
  }

  if (action === "estimate") {
    if (visit.endedAt) return badRequest("Visit already ended", 409);
    const productIds: string[] = Array.isArray(body.productIds) && body.productIds.length ? body.productIds.map(String) : visit.items.map((i) => i.productId);
    if (!productIds.length) return badRequest("Add at least one product to the visit first");
    const products = await prisma.product.findMany({ where: { id: { in: productIds } } });
    if (!products.length) return badRequest("No valid products selected");

    const rates = await getLatestRates();
    const lines = products.map((p) => {
      const priced = computeProductPrice(p, rates);
      return {
        productId: p.id,
        label: `${p.name} (${p.sku})`,
        weightGrams: p.weightGrams,
        makingCharge: p.makingCharge,
        stoneValue: p.stoneValue,
        goldRate: priced.goldRate,
        quotedPrice: priced.price,
      };
    });
    const subtotal = lines.reduce((s, l) => s + l.quotedPrice, 0);
    const priced = await priceWithOffer({
      customerId: visit.customerId,
      subtotal,
      staffDiscount: Math.max(0, Number(body.discount) || 0),
      offerCode: body.offerCode ? String(body.offerCode) : null,
      privileged: false,
    });
    if (!priced.ok) return badRequest(priced.error, priced.status);
    const discount = priced.discount;
    const total = subtotal - discount;
    const primaryRate = rates["22K"] ?? lines[0]?.goldRate ?? null;

    const estimate = await prisma.estimate.create({
      data: {
        customerId: visit.customerId,
        visitId,
        itemsJson: JSON.stringify(lines),
        subtotal,
        discount,
        total,
        offerCode: priced.offerCode,
        goldRateUsed: primaryRate,
        validUntil: new Date(Date.now() + 7 * 86400000),
        lines: { create: lines },
        saleLinks: { create: { token: randomUUID().replace(/-/g, ""), expiresAt: new Date(Date.now() + 7 * 86400000) } },
      },
      include: { lines: true, saleLinks: true },
    });
    await auditLog("CREATE", "Estimate", estimate.id, session.userId, { visitId, total, discount, offerCode: priced.offerCode });
    await refreshCustomerStage(visit.customerId);
    return NextResponse.json(estimate, { status: 201 });
  }

  if (action === "end") {
    const outcome = String(body.outcome || "");
    if (!(OUTCOMES as readonly string[]).includes(outcome)) return badRequest(`Outcome must be one of ${OUTCOMES.join(", ")}`);
    if (visit.endedAt) return badRequest("Visit already ended", 409);
    const updated = await prisma.visit.update({
      where: { id: visitId },
      data: {
        outcome: outcome as (typeof OUTCOMES)[number],
        endedAt: new Date(),
        notes: body.notes ? String(body.notes) : visit.notes,
      },
    });
    await auditLog("END", "Visit", visitId, session.userId, { outcome });
    await refreshCustomerStage(visit.customerId);
    return NextResponse.json(updated);
  }

  return badRequest("Unknown action");
}
