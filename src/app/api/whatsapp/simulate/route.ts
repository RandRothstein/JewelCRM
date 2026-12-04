import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSession, badRequest, MANAGEMENT } from "@/lib/api";
import { handleInbound } from "@/lib/whatsapp-bot";
import { whatsappProvider } from "@/lib/adapters/whatsapp";
import { isPracticeMode } from "@/lib/settings";

/** Runs a customer reply through the WhatsApp bot without Meta, for demos and testing. */
export async function POST(req: NextRequest) {
  const auth = await requireSession([...MANAGEMENT, "SALES_CRO", "MARKETING_CRO"]);
  if ("error" in auth) return auth.error;
  if (process.env.NODE_ENV === "production" || whatsappProvider() === "meta") {
    return badRequest("Simulated replies are disabled in production and when Meta WhatsApp is active", 404);
  }
  if (whatsappProvider() !== "mock" && !(await isPracticeMode())) {
    return badRequest("Simulated replies are only available with the mock provider or in practice mode", 403);
  }
  const b = await req.json().catch(() => ({}));
  const text = String(b.text || "").trim();
  if (!text) return badRequest("Message text is required");
  const customer = b.customerId ? await prisma.customer.findUnique({ where: { id: String(b.customerId) } }) : null;
  const phone = customer?.phone || String(b.phone || "");
  if (!phone) return badRequest("Customer or phone is required");
  const result = await handleInbound({ from: phone, text });
  return NextResponse.json(result);
}
