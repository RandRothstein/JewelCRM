import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { notifyUser } from "@/lib/notify";
import { parseDate } from "@/lib/api";

const shiftInclude = { user: { select: { id: true, name: true, role: true } }, rack: true } as const;

type ShiftRecord = Prisma.StaffShiftGetPayload<{ include: typeof shiftInclude }>;
type ShiftWrite = { error: string; status: number } | { skipped: true } | { shift: ShiftRecord };

export type ShiftInput = {
  userId: string;
  rackId?: string | null;
  task?: string | null;
  notes?: string | null;
  plannedStart: Date;
  plannedEnd: Date;
};

type Interval = { userId: string; start: Date; end: Date };

function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) {
  return aStart < bEnd && aEnd > bStart;
}

function windowLabel(start: Date, end: Date) {
  return `${start.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} – ${end.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
}

async function clashMessage(userId: string, start: Date, end: Date, exceptId?: string, pending: Interval[] = []) {
  const inBatch = pending.find((p) => p.userId === userId && overlaps(start, end, p.start, p.end));
  if (inBatch) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    return `${user?.name || "This person"} already has an overlapping shift in this file (${windowLabel(inBatch.start, inBatch.end)})`;
  }
  const clash = await prisma.staffShift.findFirst({
    where: { userId, ...(exceptId ? { id: { not: exceptId } } : {}), plannedStart: { lt: end }, plannedEnd: { gt: start } },
    include: { user: { select: { name: true } } },
  });
  if (!clash) return null;
  return `${clash.user.name} already has an overlapping shift (${windowLabel(clash.plannedStart, clash.plannedEnd)})`;
}

export async function createShift(input: ShiftInput, actorId: string, pending: Interval[] = []): Promise<ShiftWrite> {
  if (input.plannedEnd <= input.plannedStart) return { error: "End time must be after start time" as const, status: 400 as const };
  const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, name: true } });
  if (!user) return { error: "Staff member not found" as const, status: 404 as const };
  if (input.rackId && !(await prisma.rack.findUnique({ where: { id: input.rackId }, select: { id: true } }))) {
    return { error: "Rack not found" as const, status: 404 as const };
  }
  const exact = await prisma.staffShift.findFirst({
    where: { userId: input.userId, plannedStart: input.plannedStart, plannedEnd: input.plannedEnd },
    select: { id: true },
  });
  if (exact || pending.some((p) => p.userId === input.userId && p.start.getTime() === input.plannedStart.getTime() && p.end.getTime() === input.plannedEnd.getTime())) {
    return { skipped: true as const };
  }
  const message = await clashMessage(input.userId, input.plannedStart, input.plannedEnd, undefined, pending);
  if (message) return { error: message, status: 409 as const };

  const shift = await prisma.staffShift.create({
    data: {
      userId: input.userId,
      rackId: input.rackId || null,
      task: input.task || null,
      notes: input.notes || null,
      plannedStart: input.plannedStart,
      plannedEnd: input.plannedEnd,
    },
    include: shiftInclude,
  });
  const body = `${windowLabel(input.plannedStart, input.plannedEnd)}${shift.task ? ` · ${shift.task}` : ""}${shift.rack ? ` · ${shift.rack.name}` : ""}`;
  await notifyUser(input.userId, { title: "New shift assigned", body, link: "/shifts", whatsapp: true });
  const notified = await prisma.staffShift.update({ where: { id: shift.id }, data: { notifiedAt: new Date() }, include: shiftInclude });
  await auditLog("CREATE", "StaffShift", shift.id, actorId, { userId: input.userId, start: input.plannedStart, end: input.plannedEnd });
  return { shift: notified };
}

export async function updateShift(id: string, input: ShiftInput, actorId: string): Promise<Exclude<ShiftWrite, { skipped: true }>> {
  const existing = await prisma.staffShift.findUnique({ where: { id } });
  if (!existing) return { error: "Shift not found" as const, status: 404 as const };
  if (input.plannedEnd <= input.plannedStart) return { error: "End time must be after start time" as const, status: 400 as const };
  if (!(await prisma.user.findUnique({ where: { id: input.userId }, select: { id: true } }))) {
    return { error: "Staff member not found" as const, status: 404 as const };
  }
  if (input.rackId && !(await prisma.rack.findUnique({ where: { id: input.rackId }, select: { id: true } }))) {
    return { error: "Rack not found" as const, status: 404 as const };
  }
  const message = await clashMessage(input.userId, input.plannedStart, input.plannedEnd, id);
  if (message) return { error: message, status: 409 as const };

  const shift = await prisma.staffShift.update({
    where: { id },
    data: {
      userId: input.userId,
      rackId: input.rackId || null,
      task: input.task || null,
      notes: input.notes || null,
      plannedStart: input.plannedStart,
      plannedEnd: input.plannedEnd,
    },
    include: shiftInclude,
  });
  const changed = existing.userId !== input.userId || existing.plannedStart.getTime() !== input.plannedStart.getTime() || existing.plannedEnd.getTime() !== input.plannedEnd.getTime() || existing.rackId !== (input.rackId || null) || (existing.task || "") !== (input.task || "");
  if (changed) {
    await notifyUser(input.userId, {
      title: "Shift updated",
      body: windowLabel(input.plannedStart, input.plannedEnd) + (shift.task ? ` · ${shift.task}` : "") + (shift.rack ? ` · ${shift.rack.name}` : ""),
      link: "/shifts",
      whatsapp: true,
    });
  }
  await auditLog("UPDATE", "StaffShift", id, actorId, { userId: input.userId, start: input.plannedStart, end: input.plannedEnd });
  return { shift };
}

function cell(row: Record<string, unknown>, keys: string[]) {
  const entries = Object.entries(row).map(([key, value]) => [key.trim().toLowerCase(), value] as const);
  for (const key of keys) {
    const found = entries.find(([name]) => name === key);
    if (found && found[1] !== null && found[1] !== undefined && String(found[1]).trim() !== "") return found[1];
  }
  return undefined;
}

export function parseShiftDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const d = new Date(Math.round((value - 25569) * 86400 * 1000));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const normalized = trimmed.replace(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/, "$1T$2");
    return parseDate(normalized);
  }
  return null;
}

export async function importShiftRows(rows: Record<string, unknown>[], actorId: string) {
  const [users, racks] = await Promise.all([
    prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, email: true } }),
    prisma.rack.findMany({ select: { id: true, code: true, name: true } }),
  ]);
  const pending: Interval[] = [];
  const errors: { row: number; error: string }[] = [];
  let imported = 0;
  let skipped = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNum = i + 2;
    const email = String(cell(row, ["email", "staffemail", "staff email"]) || "").trim().toLowerCase();
    const name = String(cell(row, ["name", "staff", "employee"]) || "").trim().toLowerCase();
    const start = parseShiftDate(cell(row, ["start", "plannedstart", "from"]));
    const end = parseShiftDate(cell(row, ["end", "plannedend", "to"]));
    if (!email && !name && !start && !end) continue;
    if (!start || !end) {
      errors.push({ row: rowNum, error: "Start and end are required" });
      continue;
    }
    let user = email ? users.find((u) => u.email.toLowerCase() === email) : undefined;
    if (!user && name) {
      const matches = users.filter((u) => u.name.toLowerCase() === name);
      if (matches.length > 1) {
        errors.push({ row: rowNum, error: `More than one staff member is named ${name}` });
        continue;
      }
      user = matches[0];
    }
    if (!user) {
      errors.push({ row: rowNum, error: "Staff member not found. Use their email." });
      continue;
    }
    const rackValue = String(cell(row, ["rack", "rackcode", "counter"]) || "").trim().toLowerCase();
    const rack = rackValue ? racks.find((r) => r.code.toLowerCase() === rackValue || r.name.toLowerCase() === rackValue) : undefined;
    if (rackValue && !rack) {
      errors.push({ row: rowNum, error: `Rack ${rackValue} not found` });
      continue;
    }
    const result = await createShift(
      {
        userId: user.id,
        rackId: rack?.id || null,
        task: cell(row, ["task"]) ? String(cell(row, ["task"])).trim() : null,
        notes: cell(row, ["notes", "note"]) ? String(cell(row, ["notes", "note"])).trim() : null,
        plannedStart: start,
        plannedEnd: end,
      },
      actorId,
      pending
    );
    if ("skipped" in result) {
      skipped += 1;
      continue;
    }
    if ("error" in result) {
      errors.push({ row: rowNum, error: result.error });
      continue;
    }
    imported += 1;
    pending.push({ userId: user.id, start, end });
  }

  await auditLog("IMPORT", "StaffShift", null, actorId, { imported, skipped, errors: errors.length });
  return { imported, skipped, errors };
}
