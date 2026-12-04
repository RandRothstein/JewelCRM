import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { countTags, recordRackCount } from "@/lib/adapters/rfid";
import { badRequest } from "@/lib/api";
import { notifyRoles } from "@/lib/notify";

function validKey(given: string | null) {
  const key = process.env.RFID_INGEST_KEY;
  if (!key || !given) return false;
  const a = Buffer.from(key);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * RFID reader upload: `{ rackCode, readerId?, tags: string[] }` (or `counts: { SKU: qty }`)
 * with header `x-rfid-key: RFID_INGEST_KEY`. Mismatches go to managers for approval.
 */
export async function POST(req: NextRequest) {
  if (!process.env.RFID_INGEST_KEY) return NextResponse.json({ error: "RFID ingest not configured (RFID_INGEST_KEY)" }, { status: 503 });
  if (!validKey(req.headers.get("x-rfid-key"))) return NextResponse.json({ error: "Invalid reader key" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const rack = b.rackId
    ? await prisma.rack.findUnique({ where: { id: String(b.rackId) } })
    : await prisma.rack.findUnique({ where: { code: String(b.rackCode || "") } });
  if (!rack) return badRequest("Rack not found", 404);

  const counts: Record<string, number> = Array.isArray(b.tags) ? countTags(b.tags.map(String)) : b.counts && typeof b.counts === "object" ? b.counts : {};
  const operatorEmail = process.env.RFID_READER_USER_EMAIL;
  const operator =
    (operatorEmail ? await prisma.user.findUnique({ where: { email: operatorEmail } }) : null) ??
    (await prisma.user.findFirst({ where: { role: { in: ["MANAGER", "OWNER"] }, active: true }, orderBy: { createdAt: "asc" } }));
  if (!operator) return badRequest("No manager account to record the scan against", 500);

  const check = await recordRackCount({ rackId: rack.id, counts, performedById: operator.id, method: "RFID_READER", source: b.readerId ? String(b.readerId) : undefined });
  if (check.mismatches.length) {
    await notifyRoles(["MANAGER", "OWNER"], { title: "Stock mismatch to approve", body: `${rack.code}: ${check.mismatches.length} item(s) differ from expected stock`, link: "/stock-check" });
  }
  await auditLog("CREATE", "StockCheck", check.id, null, { rackId: rack.id, method: "RFID_READER", readerId: b.readerId, mismatches: check.mismatches.length });
  return NextResponse.json({ checkId: check.id, mismatches: check.mismatches.length }, { status: 201 });
}
