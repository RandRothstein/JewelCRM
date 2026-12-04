import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { upsertSetting } from "@/lib/settings";
import { handleInbound } from "@/lib/whatsapp-bot";
import { verifyWhatsAppSignature } from "@/lib/adapters/whatsapp";

type MetaStatus = { id: string; status: "sent" | "delivered" | "read" | "failed"; timestamp?: string };
type MetaMessage = {
  from: string;
  id: string;
  type: string;
  text?: { body: string };
  button?: { text?: string; payload?: string };
  interactive?: { button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string } };
};
type MetaChange = {
  field: string;
  value: { statuses?: MetaStatus[]; messages?: MetaMessage[]; event?: string };
};

/** Meta reports quality as events, not numbers; map them onto the 0-100 waQualityRating setting. */
const QUALITY_BY_EVENT: Record<string, number> = { UPGRADE: 90, UNFLAGGED: 85, FLAGGED: 60, DOWNGRADE: 35 };

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  if (p.get("hub.mode") === "subscribe" && process.env.WA_VERIFY_TOKEN && p.get("hub.verify_token") === process.env.WA_VERIFY_TOKEN) {
    return new NextResponse(p.get("hub.challenge") || "", { status: 200 });
  }
  return NextResponse.json({ error: "Verification failed" }, { status: 403 });
}

export async function POST(req: NextRequest) {
  if (!process.env.WA_APP_SECRET) return NextResponse.json({ error: "Webhook not configured (WA_APP_SECRET)" }, { status: 503 });
  const raw = await req.text();
  if (!verifyWhatsAppSignature(raw, req.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }
  let payload: { entry?: { changes?: MetaChange[] }[] };
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field === "phone_number_quality_update" && change.value.event) {
        const rating = QUALITY_BY_EVENT[change.value.event];
        if (rating) await upsertSetting("waQualityRating", String(rating));
        continue;
      }
      if (change.field !== "messages") continue;

      for (const s of change.value.statuses || []) {
        const log = await prisma.messageLog.findFirst({ where: { providerRef: s.id } });
        if (!log) continue;
        const at = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
        const firstRead = s.status === "read" && !log.readAt;
        await prisma.messageLog.update({
          where: { id: log.id },
          data: {
            status: s.status.toUpperCase(),
            ...(s.status === "delivered" || s.status === "read" ? { deliveredAt: log.deliveredAt || at } : {}),
            ...(firstRead ? { readAt: at } : {}),
          },
        });
        if (firstRead && log.campaignId) {
          await prisma.campaign.update({ where: { id: log.campaignId }, data: { messagesRead: { increment: 1 } } });
        }
      }

      for (const m of change.value.messages || []) {
        const text = m.text?.body || m.button?.text || m.button?.payload || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "";
        if (!text) continue;
        if (m.id) {
          const dup = await prisma.messageLog.findFirst({ where: { providerRef: m.id, direction: "IN" } });
          if (dup) continue;
        }
        await handleInbound({ from: m.from, text, providerRef: m.id });
      }
    }
  }
  return NextResponse.json({ ok: true });
}
