import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { runAllJobs } from "@/lib/jobs";
import { requireSession, MANAGEMENT } from "@/lib/api";

function validCronSecret(given: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !given) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Runs every background job. Call from a scheduler with `x-cron-secret`, or as a signed-in manager. */
export async function POST(req: NextRequest) {
  let actorId: string | null = null;
  if (!validCronSecret(req.headers.get("x-cron-secret"))) {
    const auth = await requireSession(MANAGEMENT);
    if ("error" in auth) return auth.error;
    actorId = auth.session.userId;
  }
  const summary = await runAllJobs(actorId);
  return NextResponse.json({ ok: true, ...summary });
}
