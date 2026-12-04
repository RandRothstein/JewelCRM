import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession, badRequest, MANAGEMENT } from "@/lib/api";
import { recordSale } from "@/lib/sales";
import { fetchBill, isNjmUnreachableError, normalizePhone } from "@/lib/adapters/jewelMaster";
import { getNjmSyncStatus, syncJewelMasterBills } from "@/lib/njm-sync";

export async function GET() {
  const auth = await requireSession([...MANAGEMENT, "SALES_CRO"]);
  if ("error" in auth) return auth.error;
  const ownOnly = auth.session.role === "SALES_CRO";
  const [sales, estimates, sync] = await Promise.all([
    prisma.saleImport.findMany({
      where: ownOnly ? { croUserId: auth.session.userId } : {},
      include: { customer: { select: { id: true, name: true, phone: true } }, cro: { select: { name: true } } },
      orderBy: { soldAt: "desc" },
      take: 200,
    }),
    prisma.estimate.findMany({
      where: { status: "OPEN", ...(ownOnly ? { visit: { assignedCroId: auth.session.userId } } : {}) },
      include: { customer: { select: { name: true, phone: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    getNjmSyncStatus(),
  ]);
  return NextResponse.json({
    sales,
    sync,
    estimates: estimates.map((e) => ({ id: e.id, total: e.total, offerCode: e.offerCode, createdAt: e.createdAt, customer: e.customer })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireSession([...MANAGEMENT, "SALES_CRO"]);
  if ("error" in auth) return auth.error;
  const { session } = auth;
  const management = MANAGEMENT.includes(session.role);

  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "");

  if (action === "lookup") {
    const billNo = String(b.billNo || "").trim();
    if (!billNo) return badRequest("Bill number is required");
    const estimateId = b.estimateId ? String(b.estimateId) : null;

    try {
      const [bill, existing, estimate] = await Promise.all([
        fetchBill(billNo),
        prisma.saleImport.findUnique({ where: { externalRef: billNo }, select: { id: true } }),
        estimateId
          ? prisma.estimate.findUnique({ where: { id: estimateId }, include: { customer: { select: { name: true, phone: true } } } })
          : Promise.resolve(null),
      ]);
      if (!bill) return badRequest(`Bill ${billNo} not found in Jewel Master`, 404);

      const estPhone = estimate?.customer.phone ? normalizePhone(estimate.customer.phone) : null;
      const billPhone = bill.customerPhone ? normalizePhone(bill.customerPhone) : null;
      const customerMatch = estPhone && billPhone ? estPhone === billPhone : null;

      return NextResponse.json({
        bill,
        alreadyRecorded: Boolean(existing),
        customerMatch,
        estimateCustomerPhone: estPhone,
      });
    } catch (err) {
      if (isNjmUnreachableError(err)) return badRequest(err.message, 503);
      throw err;
    }
  }

  if (action === "fromEstimate") {
    const billNo = String(b.billNo || "").trim();
    const estimateId = String(b.estimateId || "").trim();
    if (!billNo) return badRequest("Bill number is required");
    if (!estimateId) return badRequest("Estimate is required");

    const estimate = await prisma.estimate.findUnique({
      where: { id: estimateId },
      include: { customer: { select: { id: true, name: true, phone: true } } },
    });
    if (!estimate) return badRequest("Estimate not found", 404);
    if (estimate.status === "CONVERTED") return badRequest("Estimate is already billed", 409);

    let bill;
    try {
      bill = await fetchBill(billNo);
    } catch (err) {
      if (isNjmUnreachableError(err)) return badRequest(err.message, 503);
      throw err;
    }
    if (!bill) return badRequest(`Bill ${billNo} not found in Jewel Master`, 404);
    if (bill.cancelled) return badRequest(`Bill ${bill.billNo} is cancelled in Jewel Master`, 409);
    if (!(bill.amount > 0)) return badRequest(`Bill ${bill.billNo} has no positive amount in Jewel Master`, 400);

    const estPhone = estimate.customer.phone && !estimate.customer.phone.startsWith("WALKIN-") ? normalizePhone(estimate.customer.phone) : null;
    const billPhone = bill.customerPhone ? normalizePhone(bill.customerPhone) : null;
    if (estPhone && billPhone && estPhone !== billPhone) {
      return badRequest(`Bill customer (${billPhone}) does not match estimate customer (${estPhone})`, 409);
    }

    const r = await recordSale({
      externalRef: bill.billNo,
      estimateId: estimate.id,
      amount: bill.amount,
      soldAt: bill.soldAt,
      category: bill.category,
      productSkus: bill.productSkus,
      weightGrams: bill.weightGrams,
      makingCharge: bill.makingCharge,
      stoneValue: bill.stoneValue,
      couponCode: b.couponCode ? String(b.couponCode).trim().toUpperCase() : null,
      source: "ESTIMATE",
      actorId: session.userId,
    });
    if (!r.ok) return badRequest(r.error, r.status);
    if (!r.created) return badRequest(`Bill ${r.sale.externalRef} is already recorded`, 409);
    return NextResponse.json(r, { status: 201 });
  }

  if (action === "sync") {
    if (!management) return badRequest("Only the owner, manager or support can sync Jewel Master bills", 403);
    try {
      const summary = await syncJewelMasterBills(session.userId);
      return NextResponse.json(summary);
    } catch (err) {
      if (isNjmUnreachableError(err)) return badRequest(err.message, 503);
      throw err;
    }
  }

  return badRequest("Unknown action");
}
