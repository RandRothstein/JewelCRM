import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/api";

export async function GET() {
  const auth = await requireSession();
  if ("error" in auth) return auth.error;
  const userId = auth.session.userId;
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  return NextResponse.json({ items, unread });
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if ("error" in auth) return auth.error;
  const b = await req.json().catch(() => ({}));
  await prisma.notification.updateMany({
    where: { userId: auth.session.userId, readAt: null, ...(b.id ? { id: String(b.id) } : {}) },
    data: { readAt: new Date() },
  });
  return NextResponse.json({ ok: true });
}
