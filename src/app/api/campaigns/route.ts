import { NextRequest, NextResponse } from "next/server";
import type { CustomerStage } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { auditLog } from "@/lib/audit";
import { sendWhatsApp, getWhatsAppQualityRating, whatsappProvider } from "@/lib/adapters/whatsapp";
import { getSettingNumber, isPracticeMode } from "@/lib/settings";
import { requireSession, badRequest } from "@/lib/api";
import { newOfferCode } from "@/lib/offers";
import { personalStoreUrl } from "@/lib/store";

const ROLES = ["MARKETING_CRO", "SUPPORT"] as const;
const TEMPLATE_TYPES = ["FESTIVE", "BRIDAL", "NEW_ARRIVAL", "WINBACK", "BIRTHDAY", "CUSTOM"] as const;
const STAGES = ["LEAD", "PROSPECT", "INTERESTED", "ESTIMATED", "CUSTOMER", "REPEAT", "LAPSED"];

/** Pause or cap marketing sends when the WhatsApp number's quality rating drops. */
async function qualityGate() {
  const [rating, pauseBelow, throttleBelow, dailyCap] = await Promise.all([
    getWhatsAppQualityRating(),
    getSettingNumber("waQualityPauseBelow", 40),
    getSettingNumber("waQualityThrottleBelow", 70),
    getSettingNumber("waLowQualityDailyCap", 50),
  ]);
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const sentToday = await prisma.messageLog.count({ where: { campaignId: { not: null }, direction: "OUT", createdAt: { gte: startOfDay } } });
  if (rating < pauseBelow) return { rating, mode: "PAUSED" as const, remainingToday: 0 };
  if (rating < throttleBelow) return { rating, mode: "THROTTLED" as const, remainingToday: Math.max(0, dailyCap - sentToday) };
  return { rating, mode: "NORMAL" as const, remainingToday: null };
}

export async function GET() {
  const auth = await requireSession([...ROLES]);
  if ("error" in auth) return auth.error;
  const [campaigns, practiceMode, quality, maxCampaignDiscountPct] = await Promise.all([
    prisma.campaign.findMany({
      include: { offers: true, messages: { orderBy: { createdAt: "desc" }, take: 8, include: { customer: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
    }),
    isPracticeMode(),
    qualityGate(),
    getSettingNumber("maxCampaignDiscountPct", 8),
  ]);
  return NextResponse.json({ campaigns, practiceMode, templateTypes: TEMPLATE_TYPES, quality, maxCampaignDiscountPct, provider: whatsappProvider() });
}

export async function POST(req: NextRequest) {
  const auth = await requireSession([...ROLES]);
  if ("error" in auth) return auth.error;
  const { session } = auth;
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "create");

  if (action === "create") {
    const name = String(b.name || "").trim();
    const templateType = String(b.templateType || "CUSTOM");
    const message = String(b.message || "").trim();
    if (!name) return badRequest("Campaign name is required");
    if (!(TEMPLATE_TYPES as readonly string[]).includes(templateType)) return badRequest("Invalid template type");
    if (!message) return badRequest("Message body is required");
    const stages: string[] = Array.isArray(b.stages) ? b.stages.filter((s: string) => STAGES.includes(s)) : [];

    let offer: { title: string; code: string; discountType: string; discountValue: number; maxDiscount: number | null; validFrom: Date; validUntil: Date } | null = null;
    if (b.offer && Number(b.offer.discountValue) > 0) {
      const discountType = b.offer.discountType === "FLAT" ? "FLAT" : "PERCENT";
      const discountValue = Number(b.offer.discountValue);
      const cap = await getSettingNumber("maxCampaignDiscountPct", 8);
      if (discountType === "PERCENT" && discountValue > cap) return badRequest(`Campaign offers are capped at ${cap}%`);
      const validDays = Math.min(60, Math.max(1, Number(b.offer.validDays) || 14));
      offer = {
        title: String(b.offer.title || `${name} offer`),
        code: newOfferCode("CMP"),
        discountType,
        discountValue,
        maxDiscount: Number(b.offer.maxDiscount) > 0 ? Number(b.offer.maxDiscount) : null,
        validFrom: new Date(),
        validUntil: new Date(Date.now() + validDays * 86400000),
      };
    }

    const campaign = await prisma.campaign.create({
      data: {
        name,
        templateType,
        goal: b.goal ? String(b.goal) : null,
        channel: "WHATSAPP_TEMPLATE",
        segmentJson: JSON.stringify({ stages, message }),
        ...(offer ? { offers: { create: offer } } : {}),
      },
      include: { offers: true },
    });
    await auditLog("CREATE", "Campaign", campaign.id, session.userId, { templateType, stages, offer: offer?.code });
    return NextResponse.json(campaign, { status: 201 });
  }

  if (action === "send") {
    const campaign = await prisma.campaign.findUnique({ where: { id: String(b.campaignId || "") }, include: { offers: true } });
    if (!campaign) return badRequest("Campaign not found", 404);
    if (campaign.status === "SENT") return badRequest("Campaign already sent", 409);

    const gate = await qualityGate();
    if (gate.mode === "PAUSED") {
      return badRequest(`WhatsApp quality rating is ${gate.rating}; marketing sends are paused until it recovers`, 409);
    }

    let segment: { stages?: string[]; message?: string } = {};
    try {
      segment = JSON.parse(campaign.segmentJson);
    } catch {
      /* default */
    }
    const stages = (segment.stages || []).filter((s) => STAGES.includes(s)) as CustomerStage[];
    const template = segment.message || campaign.goal || `Hello {name}, a special update from our showroom.`;
    const offer = campaign.offers[0];
    const skipDays = await getSettingNumber("campaignSkipDays", 7);
    const since = new Date(Date.now() - skipDays * 86400000);

    const segmentWhere = stages.length ? { stage: { in: stages } } : {};
    const [optedIn, notOptedIn, recent] = await Promise.all([
      prisma.customer.findMany({ where: { whatsappOptIn: true, ...segmentWhere } }),
      prisma.customer.count({ where: { whatsappOptIn: false, ...segmentWhere } }),
      prisma.messageLog.findMany({
        where: { campaignId: { not: null }, direction: "OUT", createdAt: { gte: since }, customerId: { not: null } },
        select: { customerId: true },
      }),
    ]);
    const recentIds = new Set(recent.map((r) => r.customerId));
    const eligible = optedIn.filter((c) => !recentIds.has(c.id));
    const targets = gate.remainingToday === null ? eligible : eligible.slice(0, gate.remainingToday);
    const heldBack = eligible.length - targets.length;

    let sent = 0;
    let cost = 0;
    for (const c of targets) {
      const link = await personalStoreUrl(c.id);
      let body = template.replace(/\{name\}/g, c.name).replace(/\{link\}/g, link);
      if (offer) {
        const until = offer.validUntil.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
        body = body.includes("{code}") ? body.replace(/\{code\}/g, offer.code) : `${body} Use code ${offer.code} by ${until}.`;
      }
      if (!template.includes("{link}")) body = `${body} ${link}`;
      const r = await sendWhatsApp({ to: c.phone, customerId: c.id, campaignId: campaign.id, channel: "WHATSAPP_TEMPLATE", body });
      sent += 1;
      cost += r.cost;
    }
    const status = heldBack > 0 ? "PARTIAL" : "SENT";
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status, startsAt: campaign.startsAt || new Date() } });
    await auditLog("SEND", "Campaign", campaign.id, session.userId, { sent, heldBack, quality: gate.rating, skippedRecent: optedIn.length - eligible.length, notOptedIn });
    return NextResponse.json({
      sent,
      cost: Number(cost.toFixed(2)),
      skippedRecentlyMessaged: optedIn.length - eligible.length,
      excludedNoConsent: notOptedIn,
      heldBackForQuality: heldBack,
      quality: gate,
      practiceMode: await isPracticeMode(),
    });
  }

  return badRequest("Unknown action");
}
