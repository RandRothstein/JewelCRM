import { createHmac, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { getSetting, isPracticeMode } from "@/lib/settings";

export function verifyWhatsAppSignature(raw: string, header: string | null, secret = process.env.WA_APP_SECRET): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(raw).digest("hex"));
  const given = Buffer.from(header.slice(7));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export type WhatsAppChannel = "WHATSAPP_SESSION" | "WHATSAPP_TEMPLATE" | "SMS";

export type WhatsAppSendInput = {
  to: string;
  body: string;
  channel?: WhatsAppChannel;
  customerId?: string;
  campaignId?: string;
  /** Text stored in the message log instead of `body` (e.g. with one-time codes masked). */
  logBody?: string;
};

const COST = {
  WHATSAPP_SESSION: 0.12,
  WHATSAPP_TEMPLATE: 0.86,
  SMS: 0.15,
} as const;

export function whatsappProvider(): "mock" | "meta" {
  return process.env.WHATSAPP_PROVIDER === "meta" ? "meta" : "mock";
}

/**
 * Meta WhatsApp Cloud API. Business-initiated (template) messages need a pre-approved
 * template named WA_TEMPLATE_NAME whose body has one {{1}} variable for our text.
 */
async function sendViaMeta(to: string, body: string, channel: WhatsAppChannel) {
  const version = process.env.WA_API_VERSION || "v21.0";
  const phoneNumberId = process.env.WA_PHONE_NUMBER_ID;
  const token = process.env.WA_TOKEN;
  if (!phoneNumberId || !token) return { ref: null, status: "FAILED", error: "WA_PHONE_NUMBER_ID and WA_TOKEN are required" };
  const recipient = to.replace(/\D/g, "");
  const templateName = process.env.WA_TEMPLATE_NAME;
  const payload =
    channel === "WHATSAPP_TEMPLATE" && templateName
      ? {
          messaging_product: "whatsapp",
          to: recipient,
          type: "template",
          template: {
            name: templateName,
            language: { code: process.env.WA_TEMPLATE_LANG || "en" },
            components: [{ type: "body", parameters: [{ type: "text", text: body }] }],
          },
        }
      : { messaging_product: "whatsapp", to: recipient, type: "text", text: { body, preview_url: true } };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok) return { ref: null, status: "FAILED", error: data.error?.message || `HTTP ${res.status}` };
    return { ref: data.messages?.[0]?.id ?? null, status: "SENT", error: undefined };
  } catch (e) {
    return { ref: null, status: "FAILED", error: (e as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendWhatsApp(input: WhatsAppSendInput) {
  const practice = await isPracticeMode();
  let recipient = input.to;
  if (practice) {
    const staff = await prisma.user.findFirst({ where: { phone: { not: null }, active: true }, orderBy: { createdAt: "asc" } });
    recipient = process.env.PRACTICE_PHONE || staff?.phone || "+919900000001";
  }

  const channel = input.channel || "WHATSAPP_SESSION";
  const provider = whatsappProvider();
  let providerRef: string | null;
  let status: string;
  let error: string | undefined;
  if (provider === "meta") {
    ({ ref: providerRef, status, error } = await sendViaMeta(recipient, input.body, channel));
  } else {
    providerRef = `mock-wa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    status = "SENT";
    console.log(`[WhatsApp mock] → ${recipient}: ${input.logBody ?? input.body}`);
  }
  const sent = status === "SENT";
  const cost = sent ? COST[channel] : 0;

  const log = await prisma.messageLog.create({
    data: {
      campaignId: input.campaignId,
      customerId: input.customerId,
      channel,
      direction: "OUT",
      recipient,
      body: error ? `${input.logBody ?? input.body}\n[send failed: ${error}]` : input.logBody ?? input.body,
      status,
      costAmount: cost,
      providerRef,
      sentAt: sent ? new Date() : null,
    },
  });

  if (sent) {
    await prisma.monthlyCostLine.create({
      data: {
        month: new Date().toISOString().slice(0, 7),
        category: channel,
        label: `${channel} message`,
        amount: cost,
        units: 1,
        notes: practice ? "practice mode" : provider === "mock" ? "mock provider" : undefined,
      },
    });
  }

  if (input.campaignId && sent) {
    await prisma.campaign.update({
      where: { id: input.campaignId },
      data: { messagesSent: { increment: 1 }, costAmount: { increment: cost } },
    });
  }

  return { ok: sent, providerRef, recipient, cost, logId: log.id, practice, status, error };
}

/** Stores a customer's inbound WhatsApp message on their timeline. */
export async function logInboundWhatsApp(input: { from: string; body: string; customerId?: string | null; providerRef?: string | null }) {
  return prisma.messageLog.create({
    data: {
      customerId: input.customerId || undefined,
      channel: "WHATSAPP_SESSION",
      direction: "IN",
      recipient: input.from,
      body: input.body,
      status: "RECEIVED",
      costAmount: 0,
      providerRef: input.providerRef || undefined,
      sentAt: new Date(),
    },
  });
}

export async function getWhatsAppQualityRating() {
  return Number((await getSetting("waQualityRating", "80")) || 80);
}
