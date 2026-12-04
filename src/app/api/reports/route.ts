import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSettingNumber } from "@/lib/settings";
import { getLatestRates, computeProductPrice } from "@/lib/rates";
import { requireSession } from "@/lib/api";

const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => typeof x === "number");
  return v.length ? Number((v.reduce((a, b) => a + b, 0) / v.length).toFixed(2)) : null;
};

type CouponCheckRow = { code: string; value: number; billNo: string | null; status: "OK" | "MISMATCH"; issue: string | null };

/** Coupons redeemed in the CRM on `day` compared with imported Jewel Master bills for the same day. */
async function couponCheck(day: string) {
  const start = new Date(`${day}T00:00:00`);
  const end = new Date(start.getTime() + 86400000);
  const [used, billedWithCoupon] = await Promise.all([
    prisma.coupon.findMany({ where: { status: "USED", usedAt: { gte: start, lt: end } } }),
    prisma.saleImport.findMany({ where: { couponCode: { not: null }, isReturn: false, soldAt: { gte: start, lt: end } } }),
  ]);
  const bills = await prisma.saleImport.findMany({
    where: { externalRef: { in: used.map((c) => c.usedInBill).filter((b): b is string => Boolean(b)) } },
  });
  const billByRef = new Map(bills.map((b) => [b.externalRef, b]));
  const rows: CouponCheckRow[] = used.map((c) => {
    const bill = c.usedInBill ? billByRef.get(c.usedInBill) : undefined;
    if (!bill) return { code: c.code, value: c.value, billNo: c.usedInBill, status: "MISMATCH", issue: "Bill not found in imported billing" };
    if (bill.couponCode && bill.couponCode !== c.code) {
      return { code: c.code, value: c.value, billNo: c.usedInBill, status: "MISMATCH", issue: `Bill shows coupon ${bill.couponCode}` };
    }
    return { code: c.code, value: c.value, billNo: c.usedInBill, status: "OK", issue: null };
  });
  const redeemedCodes = new Set(used.map((c) => c.code));
  for (const bill of billedWithCoupon) {
    const code = bill.couponCode as string;
    if (redeemedCodes.has(code)) continue;
    const coupon = await prisma.coupon.findUnique({ where: { code } });
    rows.push({
      code,
      value: coupon?.value || 0,
      billNo: bill.externalRef,
      status: "MISMATCH",
      issue: !coupon
        ? "Coupon on the bill does not exist in the CRM"
        : coupon.status !== "USED"
          ? "Coupon on the bill was never redeemed in the CRM"
          : `Coupon was redeemed against bill ${coupon.usedInBill}`,
    });
  }
  return { date: day, redeemed: used.length, mismatches: rows.filter((r) => r.status === "MISMATCH").length, rows };
}

export async function GET(req: NextRequest) {
  const auth = await requireSession(["OWNER", "MANAGER", "MARKETING_CRO", "SUPPORT"]);
  if ("error" in auth) return auth.error;
  const isMarketing = auth.session.role === "MARKETING_CRO";
  const today = new Date();
  const localDay = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.nextUrl.searchParams.get("couponDate") || "") ? (req.nextUrl.searchParams.get("couponDate") as string) : localDay;
  const slowDays = await getSettingNumber("slowMoverDays", 120);
  const slowCutoff = new Date(Date.now() - slowDays * 86400000);
  const since30 = new Date(Date.now() - 30 * 86400000);

  const [sales, campaigns, products, feedback, rates, stageCounts, estimates, coupons] = await Promise.all([
    prisma.saleImport.findMany({ include: { cro: { select: { name: true } } }, orderBy: { soldAt: "desc" } }),
    prisma.campaign.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.product.findMany({ where: { stockQty: { gt: 0 } }, orderBy: { acquiredAt: "asc" } }),
    prisma.feedback.findMany(),
    getLatestRates(),
    prisma.customer.groupBy({ by: ["stage"], _count: true }),
    prisma.estimate.groupBy({ by: ["status"], _count: true, _sum: { total: true } }),
    couponCheck(day),
  ]);

  const signed = (s: { amount: number; isReturn: boolean }) => (s.isReturn ? -s.amount : s.amount);
  const byCategory: Record<string, number> = {};
  const byCro: Record<string, number> = {};
  const byMonth: Record<string, number> = {};
  for (const s of sales) {
    byCategory[s.category || "General"] = (byCategory[s.category || "General"] || 0) + signed(s);
    byCro[s.cro?.name || "Unattributed"] = (byCro[s.cro?.name || "Unattributed"] || 0) + signed(s);
    const m = s.soldAt.toISOString().slice(0, 7);
    byMonth[m] = (byMonth[m] || 0) + signed(s);
  }

  const slow = products
    .filter((p) => p.acquiredAt < slowCutoff)
    .map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      stockQty: p.stockQty,
      ageDays: Math.floor((Date.now() - p.acquiredAt.getTime()) / 86400000),
      value: computeProductPrice(p, rates).price * p.stockQty,
    }));

  const promoters = feedback.filter((f) => f.nps >= 9).length;
  const detractors = feedback.filter((f) => f.nps <= 6).length;

  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const startOfYear = new Date(today.getFullYear(), 0, 1);
  const startOfLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const startOfLyMonth = new Date(today.getFullYear() - 1, today.getMonth(), 1);
  const lySameTime = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate(), today.getHours(), today.getMinutes(), today.getSeconds());
  const startOfLyYear = new Date(today.getFullYear() - 1, 0, 1);

  const sumBetween = (from: Date, to?: Date) =>
    sales.filter((s) => s.soldAt >= from && (!to || s.soldAt <= to)).reduce((acc, x) => acc + signed(x), 0);

  const mtd = sumBetween(startOfMonth, today);
  const lyMtd = sumBetween(startOfLyMonth, lySameTime);
  const ytd = sumBetween(startOfYear, today);
  const lyYtd = sumBetween(startOfLyYear, lySameTime);
  const lastMonth = sumBetween(startOfLastMonth, new Date(startOfMonth.getTime() - 1));

  const pctChange = (curr: number, prev: number) => (prev > 0 ? Math.round(((curr - prev) / prev) * 100) : null);

  const billRows = sales.filter((s) => !s.isReturn);
  const returnRows = sales.filter((s) => s.isReturn);
  const grossSales = billRows.reduce((s, x) => s + x.amount, 0);
  const returnsTotal = returnRows.reduce((s, x) => s + x.amount, 0);
  const netTotal = grossSales - returnsTotal;
  const avgBillValue = billRows.length ? Math.round(grossSales / billRows.length) : 0;
  const returnRatePct = grossSales > 0 ? Number(((returnsTotal / grossSales) * 100).toFixed(1)) : 0;
  const totalWeightGrams = Number(
    (billRows.reduce((s, x) => s + (x.weightGrams || 0), 0) - returnRows.reduce((s, x) => s + (x.weightGrams || 0), 0)).toFixed(2)
  );
  const totalEstimates = estimates.reduce((s, e) => s + e._count, 0);
  const convertedEstimates = estimates.find((e) => e.status === "CONVERTED")?._count || 0;
  const estimateConversionPct = totalEstimates > 0 ? Math.round((convertedEstimates / totalEstimates) * 100) : null;

  return NextResponse.json({
    sales: {
      total: netTotal,
      last30Days: sales.filter((s) => s.soldAt >= since30).reduce((s, x) => s + signed(x), 0),
      mtd,
      lyMtd,
      mtdYoYPct: pctChange(mtd, lyMtd),
      ytd,
      lyYtd,
      ytdYoYPct: pctChange(ytd, lyYtd),
      lastMonth,
      avgBillValue,
      returnRatePct,
      totalWeightGrams,
      estimateConversionPct,
      count: billRows.length,
      returns: returnsTotal,
      byCategory,
      byCro: isMarketing ? {} : byCro,
      byMonth,
    },
    campaigns: campaigns.map((c) => ({
      id: c.id,
      name: c.name,
      templateType: c.templateType,
      status: c.status,
      messagesSent: c.messagesSent,
      messagesRead: c.messagesRead,
      holdsCreated: c.holdsCreated,
      visitsBooked: c.visitsBooked,
      paymentsCount: c.paymentsCount,
      salesWithin14d: c.salesWithin14d,
      costAmount: c.costAmount,
    })),
    stock: {
      slowMoverDays: slowDays,
      totalUnits: products.reduce((s, p) => s + p.stockQty, 0),
      slowMovers: slow,
      slowValue: slow.reduce((s, p) => s + p.value, 0),
    },
    feedback: {
      count: feedback.length,
      avgNps: avg(feedback.map((f) => f.nps)),
      npsScore: feedback.length ? Math.round(((promoters - detractors) / feedback.length) * 100) : null,
      avgStore: avg(feedback.map((f) => f.storeRating)),
      avgStaff: avg(feedback.map((f) => f.staffRating)),
      avgCollection: avg(feedback.map((f) => f.collectionRating)),
    },
    customersByStage: Object.fromEntries(stageCounts.map((s) => [s.stage, s._count])),
    estimates: estimates.map((e) => ({ status: e.status, count: e._count, total: e._sum.total || 0 })),
    coupons,
  });
}
