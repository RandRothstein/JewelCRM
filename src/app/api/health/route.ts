import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { whatsappProvider } from "@/lib/adapters/whatsapp";
import { paymentProvider } from "@/lib/adapters/payments";
import { rfidProvider } from "@/lib/adapters/rfid";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({
      ok: true,
      db: "connected",
      providers: {
        whatsapp: whatsappProvider(),
        payments: paymentProvider(),
        rfid: rfidProvider(),
      },
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, db: "error", error: (e as Error).message },
      { status: 503 }
    );
  }
}
