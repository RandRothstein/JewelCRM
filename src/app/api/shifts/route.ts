import { NextRequest, NextResponse } from "next/server";
import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { requireSession, badRequest, parseDate, MANAGEMENT } from "@/lib/api";
import { createShift, updateShift } from "@/lib/shifts";

const MANAGER_ONLY: Role[] = ["MANAGER"];

export async function GET() {
  const auth = await requireSession(["OWNER", "MANAGER", "GREETER", "SALES_CRO", "SUPPORT"]);
  if ("error" in auth) return auth.error;
  const [shifts, users, racks] = await Promise.all([
    prisma.staffShift.findMany({
      where: { plannedEnd: { gte: new Date() } },
      include: { user: { select: { id: true, name: true, role: true } }, rack: true },
      orderBy: { plannedStart: "asc" },
    }),
    prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
    prisma.rack.findMany({ orderBy: { code: "asc" } }),
  ]);
  return NextResponse.json({ shifts, users, racks });
}

function readInput(b: Record<string, unknown>, fallback?: { userId: string; plannedStart: Date; plannedEnd: Date; rackId: string | null; task: string | null; notes: string | null }) {
  const userId = b.userId !== undefined ? String(b.userId || "") : fallback?.userId || "";
  const start = b.plannedStart !== undefined ? parseDate(b.plannedStart) : fallback?.plannedStart || null;
  const end = b.plannedEnd !== undefined ? parseDate(b.plannedEnd) : fallback?.plannedEnd || null;
  const rackId = b.rackId !== undefined ? (b.rackId ? String(b.rackId) : null) : fallback?.rackId || null;
  const task = b.task !== undefined ? (b.task ? String(b.task) : null) : fallback?.task || null;
  const notes = b.notes !== undefined ? (b.notes ? String(b.notes) : null) : fallback?.notes || null;
  return { userId, start, end, rackId, task, notes };
}

export async function POST(req: NextRequest) {
  const auth = await requireSession(MANAGEMENT);
  if ("error" in auth) return auth.error;
  const b = await req.json().catch(() => ({}));
  const input = readInput(b);
  if (!input.userId || !input.start || !input.end) return badRequest("User, start and end times are required");
  const result = await createShift(
    { userId: input.userId, rackId: input.rackId, task: input.task, notes: input.notes, plannedStart: input.start, plannedEnd: input.end },
    auth.session.userId
  );
  if ("error" in result) return badRequest(result.error, result.status);
  if ("skipped" in result) return NextResponse.json({ skipped: true });
  return NextResponse.json(result.shift, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSession(MANAGER_ONLY);
  if ("error" in auth) return auth.error;
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || "");
  if (!id) return badRequest("id required");
  const existing = await prisma.staffShift.findUnique({ where: { id } });
  if (!existing) return badRequest("Shift not found", 404);
  const input = readInput(b, existing);
  if (!input.userId || !input.start || !input.end) return badRequest("User, start and end times are required");
  const result = await updateShift(
    id,
    { userId: input.userId, rackId: input.rackId, task: input.task, notes: input.notes, plannedStart: input.start, plannedEnd: input.end },
    auth.session.userId
  );
  if ("error" in result) return badRequest(result.error, result.status);
  return NextResponse.json(result.shift);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSession(MANAGEMENT);
  if ("error" in auth) return auth.error;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return badRequest("id required");
  await prisma.staffShift.delete({ where: { id } }).catch(() => null);
  await auditLog("DELETE", "StaffShift", id, auth.session.userId);
  return NextResponse.json({ deleted: true });
}
