import { prisma } from "@/lib/prisma";
import { getSetting, upsertSetting } from "@/lib/settings";
import { recordSale, recordReturn } from "@/lib/sales";
import { fetchBillsSince, fetchReturnsSince, isNjmUnreachableError } from "@/lib/adapters/jewelMaster";

export type NjmSyncSummary = {
  ranAt: string;
  since: string;
  billsCreated: number;
  returnsCreated: number;
  skipped: number;
  returnsSkippedNoOriginal: number;
  estimatesLinked: number;
  errors: string[];
  error?: string;
  alreadyRunning?: boolean;
};

export type NjmSyncStatus = {
  lastSyncAt: string | null;
  lastResult: NjmSyncSummary | null;
};

const syncState = globalThis as unknown as { jewelcrmNjmSyncRunning?: boolean };

function staffSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 32);
}

async function loadStaffMap(): Promise<Map<string, string>> {
  const users = await prisma.user.findMany({
    where: { active: true },
    select: { id: true, name: true, email: true },
  });
  const map = new Map<string, string>();
  for (const u of users) {
    map.set(u.email.toLowerCase(), u.id);
    map.set(u.name.toLowerCase(), u.id);
    const m = u.email.toLowerCase().match(/^salesman\.([a-z0-9]+)@jewelcrm\.local$/);
    if (m) map.set(m[1], u.id);
  }
  return map;
}

function matchStaff(staffMap: Map<string, string>, rawStaff: string | null): string | null {
  if (!rawStaff) return null;
  const key = rawStaff.trim().toLowerCase();
  if (!key) return null;
  const slug = staffSlug(key);
  return (
    staffMap.get(key) ||
    staffMap.get(`salesman.${slug}@jewelcrm.local`) ||
    staffMap.get(slug) ||
    null
  );
}

async function resolveWatermark(): Promise<Date> {
  const saved = await getSetting("njmLastSyncAt", "");
  if (saved) {
    const d = new Date(saved);
    if (!Number.isNaN(d.getTime())) {
      return new Date(d.getTime() - 2 * 86400000);
    }
  }
  const latest = await prisma.saleImport.findFirst({
    orderBy: { soldAt: "desc" },
    select: { soldAt: true },
  });
  if (latest?.soldAt) {
    return new Date(latest.soldAt.getTime() - 2 * 86400000);
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

export async function getNjmSyncStatus(): Promise<NjmSyncStatus> {
  const [lastSyncAt, rawResult] = await Promise.all([
    getSetting("njmLastSyncAt", ""),
    getSetting("njmLastSyncResult", ""),
  ]);
  let lastResult: NjmSyncSummary | null = null;
  if (rawResult) {
    try {
      lastResult = JSON.parse(rawResult) as NjmSyncSummary;
    } catch {
      lastResult = null;
    }
  }
  return { lastSyncAt: lastSyncAt || null, lastResult };
}

export async function syncJewelMasterBills(actorId: string | null = null): Promise<NjmSyncSummary> {
  const nowIso = new Date().toISOString();
  if (syncState.jewelcrmNjmSyncRunning) {
    return {
      ranAt: nowIso,
      since: nowIso,
      billsCreated: 0,
      returnsCreated: 0,
      skipped: 0,
      returnsSkippedNoOriginal: 0,
      estimatesLinked: 0,
      errors: [],
      alreadyRunning: true,
    };
  }

  syncState.jewelcrmNjmSyncRunning = true;
  const since = await resolveWatermark();
  const summary: NjmSyncSummary = {
    ranAt: nowIso,
    since: since.toISOString(),
    billsCreated: 0,
    returnsCreated: 0,
    skipped: 0,
    returnsSkippedNoOriginal: 0,
    estimatesLinked: 0,
    errors: [],
  };

  try {
    const [bills, returns, staffMap] = await Promise.all([
      fetchBillsSince(since),
      fetchReturnsSince(since),
      loadStaffMap(),
    ]);

    for (const bill of bills) {
      const existing = await prisma.saleImport.findUnique({
        where: { externalRef: bill.billNo },
        select: { id: true },
      });
      if (existing) {
        summary.skipped += 1;
        continue;
      }

      let customerId: string | null = null;
      if (bill.customerPhone) {
        let customer = await prisma.customer.findUnique({
          where: { phone: bill.customerPhone },
          select: { id: true },
        });
        if (!customer) {
          customer = await prisma.customer.create({
            data: {
              name: bill.customerName || "Customer",
              phone: bill.customerPhone,
              source: "JEWEL_MASTER",
              stage: "PROSPECT",
            },
            select: { id: true },
          });
          await prisma.loyaltyAccount.upsert({
            where: { customerId: customer.id },
            update: {},
            create: { customerId: customer.id, points: 0, tier: "GOLD" },
          });
        }
        customerId = customer.id;
      }

      let estimateId: string | null = null;
      if (customerId && bill.productSkus.length > 0) {
        const skuSet = new Set(bill.productSkus.map((s) => s.toUpperCase()));
        const openEstimates = await prisma.estimate.findMany({
          where: { customerId, status: "OPEN" },
          include: { lines: { include: { product: { select: { sku: true } } } } },
        });
        const matching = openEstimates.filter((est) =>
          est.lines.some((line) => line.product?.sku && skuSet.has(line.product.sku.toUpperCase()))
        );
        if (matching.length === 1) {
          estimateId = matching[0].id;
        }
      }

      const croUserId = estimateId ? null : matchStaff(staffMap, bill.staff);

      try {
        const r = await recordSale({
          externalRef: bill.billNo,
          amount: bill.amount,
          customerId,
          croUserId,
          estimateId,
          category: bill.category,
          productSkus: bill.productSkus,
          weightGrams: bill.weightGrams,
          makingCharge: bill.makingCharge,
          stoneValue: bill.stoneValue,
          soldAt: bill.soldAt,
          source: "NJM_SYNC",
          actorId,
        });
        if (!r.ok) {
          summary.errors.push(`Bill ${bill.billNo}: ${r.error}`);
        } else if (r.created) {
          summary.billsCreated += 1;
          if (estimateId) summary.estimatesLinked += 1;
        } else {
          summary.skipped += 1;
        }
      } catch (err) {
        if ((err as { code?: string })?.code === "P2002") {
          summary.skipped += 1;
        } else {
          summary.errors.push(`Bill ${bill.billNo}: ${(err as Error).message}`);
        }
      }
    }

    for (const ret of returns) {
      const existing = await prisma.saleImport.findUnique({
        where: { externalRef: ret.externalRef },
        select: { id: true },
      });
      if (existing) {
        summary.skipped += 1;
        continue;
      }

      try {
        const r = await recordReturn({
          externalRef: ret.externalRef,
          returnOfRef: ret.returnOfRef,
          amount: ret.amount > 0 ? ret.amount : undefined,
          soldAt: ret.soldAt,
          source: "NJM_SYNC",
          actorId,
        });
        if (r.ok) {
          summary.returnsCreated += 1;
        } else if (r.status === 404) {
          summary.returnsSkippedNoOriginal += 1;
        } else if (r.status === 409) {
          summary.skipped += 1;
        } else {
          summary.errors.push(`Return ${ret.externalRef}: ${r.error}`);
        }
      } catch (err) {
        if ((err as { code?: string })?.code === "P2002") {
          summary.skipped += 1;
        } else {
          summary.errors.push(`Return ${ret.externalRef}: ${(err as Error).message}`);
        }
      }
    }

    const finishedAt = new Date().toISOString();
    summary.ranAt = finishedAt;
    await Promise.all([
      upsertSetting("njmLastSyncAt", finishedAt, "Last successful Jewel Master bill sync"),
      upsertSetting("njmLastSyncResult", JSON.stringify(summary), "Last Jewel Master bill sync result"),
    ]);
    return summary;
  } catch (err) {
    summary.error = (err as Error).message;
    await upsertSetting("njmLastSyncResult", JSON.stringify(summary), "Last Jewel Master bill sync result").catch(() => undefined);
    if (isNjmUnreachableError(err)) throw err;
    throw err;
  } finally {
    syncState.jewelcrmNjmSyncRunning = false;
  }
}
