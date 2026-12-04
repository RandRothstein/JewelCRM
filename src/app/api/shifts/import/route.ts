import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { requireSession, badRequest } from "@/lib/api";
import { importShiftRows } from "@/lib/shifts";

export async function POST(req: NextRequest) {
  const auth = await requireSession(["MANAGER"]);
  if ("error" in auth) return auth.error;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return badRequest("XLSX file required");
  const workbook = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) return badRequest("The workbook has no sheets");
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
  if (!rows.length) return badRequest("The sheet has no rows");
  const result = await importShiftRows(rows, auth.session.userId);
  return NextResponse.json(result);
}
