import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendWhatsApp } from "@/lib/adapters/whatsapp";
import { getSetting } from "@/lib/settings";

type Payload = { title: string; body: string; link?: string; whatsapp?: boolean };

/** In-app notification, optionally mirrored to the staff member's WhatsApp. */
export async function notifyUser(userId: string, p: Payload) {
  const n = await prisma.notification.create({ data: { userId, title: p.title, body: p.body, link: p.link } });
  if (p.whatsapp) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (user?.phone) await sendWhatsApp({ to: user.phone, body: `${p.title}: ${p.body}` });
  }
  return n;
}

export async function notifyRoles(roles: Role[], p: Payload) {
  const users = await prisma.user.findMany({ where: { role: { in: roles }, active: true }, select: { id: true } });
  for (const u of users) await notifyUser(u.id, p);
  return users.length;
}

/** Unhappy or bridal feedback goes to the owner/manager inbox and to the owner alert phone. */
export async function alertOnFeedback(feedback: { id: string; nps: number; bridal: boolean; comment: string | null; customerId: string | null }) {
  if (feedback.nps > 6 && !feedback.bridal) return false;
  const customer = feedback.customerId ? await prisma.customer.findUnique({ where: { id: feedback.customerId } }) : null;
  const who = customer ? `${customer.name} (${customer.phone})` : "A guest";
  const title = feedback.nps <= 6 ? `Unhappy feedback · NPS ${feedback.nps}` : `Bridal feedback · NPS ${feedback.nps}`;
  const body = `${who}${feedback.comment ? `: "${feedback.comment}"` : ""}`;
  await notifyRoles(["OWNER", "MANAGER"], { title, body, link: "/feedback" });
  const phone = await getSetting("ownerAlertPhone", "");
  if (phone) await sendWhatsApp({ to: phone, body: `${title} — ${body}` });
  return true;
}
