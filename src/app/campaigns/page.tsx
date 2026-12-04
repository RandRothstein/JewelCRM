"use client";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, inr, fmtDate, fmtDateTime } from "@/lib/client";
import { Badge, Field, Notice, PageHeader } from "@/components/ui";
import { t } from "@/lib/i18n";

type Campaign = {
  id: string;
  name: string;
  templateType: string;
  goal: string | null;
  status: string;
  messagesSent: number;
  messagesRead: number;
  holdsCreated: number;
  visitsBooked: number;
  paymentsCount: number;
  salesWithin14d: number;
  costAmount: number;
  segmentJson: string;
  offers: { id: string; code: string; title: string; discountType: string; discountValue: number; validUntil: string }[];
  messages: { id: string; recipient: string; status: string; body: string; sentAt: string | null; customer: { name: string } | null }[];
};
type Quality = { rating: number; mode: "NORMAL" | "THROTTLED" | "PAUSED"; remainingToday: number | null };
type SendResult = { sent: number; cost: number; skippedRecentlyMessaged: number; excludedNoConsent: number; heldBackForQuality: number; practiceMode: boolean };

const TEMPLATES: Record<string, string> = {
  FESTIVE: "Hi {name}, celebrate the festive season with our new gold collection. Visit us this week!",
  BRIDAL: "Hi {name}, our bridal gold & diamond sets are now on display. Book a private viewing.",
  NEW_ARRIVAL: "Hi {name}, new arrivals just landed in the showroom. Come see them first.",
  WINBACK: "Hi {name}, we miss you! Enjoy a complimentary cleaning and a fresh look at our latest designs.",
  BIRTHDAY: "Happy birthday {name}! Visit us this month for a special gift.",
  CUSTOM: "",
};
const STAGES = ["LEAD", "PROSPECT", "INTERESTED", "ESTIMATED", "CUSTOMER", "REPEAT", "LAPSED"];
const emptyOffer = { enabled: false, title: "", discountType: "PERCENT", discountValue: "", validDays: "14", maxDiscount: "" };

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [practice, setPractice] = useState(true);
  const [quality, setQuality] = useState<Quality | null>(null);
  const [cap, setCap] = useState(8);
  const [provider, setProvider] = useState("mock");
  const [form, setForm] = useState({ name: "", templateType: "FESTIVE", goal: "", message: TEMPLATES.FESTIVE, stages: [] as string[] });
  const [offer, setOffer] = useState(emptyOffer);
  const [results, setResults] = useState<Record<string, SendResult>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await apiFetch<{ campaigns: Campaign[]; practiceMode: boolean; quality: Quality; maxCampaignDiscountPct: number; provider: string }>("/api/campaigns");
      setCampaigns(d.campaigns);
      setPractice(d.practiceMode);
      setQuality(d.quality);
      setCap(d.maxCampaignDiscountPct);
      setProvider(d.provider);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await apiFetch("/api/campaigns", {
        method: "POST",
        json: {
          action: "create",
          ...form,
          offer: offer.enabled
            ? { title: offer.title, discountType: offer.discountType, discountValue: Number(offer.discountValue), validDays: Number(offer.validDays), maxDiscount: Number(offer.maxDiscount) || undefined }
            : undefined,
        },
      });
      setForm({ ...form, name: "", goal: "" });
      setOffer(emptyOffer);
      setMessage("Campaign created as draft.");
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function send(id: string) {
    setError(null);
    setMessage(null);
    try {
      const r = await apiFetch<SendResult>("/api/campaigns", { method: "POST", json: { action: "send", campaignId: id } });
      setResults({ ...results, [id]: r });
      setMessage(`Sent ${r.sent} message(s).${r.heldBackForQuality ? ` ${r.heldBackForQuality} held back by the quality limit; send again tomorrow.` : ""}`);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const toggleStage = (s: string) => setForm({ ...form, stages: form.stages.includes(s) ? form.stages.filter((x) => x !== s) : [...form.stages, s] });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t("campaigns.eyebrow")}
        title={t("campaigns.title")}
        description="Template-based WhatsApp campaigns sent only to customers who opted in. Each message carries the customer's personal store link. Recently messaged customers are skipped automatically."
      />
      {practice && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{t("practiceMode")}</div>}
      {quality && quality.mode !== "NORMAL" && (
        <div className={`rounded-xl border px-4 py-3 text-sm ${quality.mode === "PAUSED" ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
          WhatsApp quality rating is {quality.rating}.{" "}
          {quality.mode === "PAUSED" ? "Marketing sends are paused until it recovers." : `Marketing sends are limited to ${quality.remainingToday} more today.`}
        </div>
      )}
      <Notice error={error} message={message} />

      <form onSubmit={create} className="card grid gap-4 p-5 md:grid-cols-6">
        <div className="md:col-span-2"><Field label="Campaign name"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field></div>
        <div className="md:col-span-2">
          <Field label="Template type">
            <select value={form.templateType} onChange={(e) => setForm({ ...form, templateType: e.target.value, message: TEMPLATES[e.target.value] ?? form.message })}>
              {Object.keys(TEMPLATES).map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
        </div>
        <div className="md:col-span-2"><Field label="Goal"><input value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} placeholder="Drive 10 visits" /></Field></div>
        <div className="md:col-span-6">
          <Field label="Message ({name}, {link} and {code} are filled in per customer)">
            <textarea rows={3} required value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          </Field>
        </div>
        <div className="md:col-span-6">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-500">Segment by stage (none = all opted-in)</div>
          <div className="flex flex-wrap gap-2">{STAGES.map((s) => <button type="button" key={s} className={form.stages.includes(s) ? "gold-button" : "soft-button"} onClick={() => toggleStage(s)}>{s}</button>)}</div>
        </div>
        <label className="flex items-center gap-2 text-sm md:col-span-6">
          <input type="checkbox" className="!w-auto" checked={offer.enabled} onChange={(e) => setOffer({ ...offer, enabled: e.target.checked })} />
          Attach an offer code (max {cap}%; one offer per estimate, never combined with personal offers)
        </label>
        {offer.enabled && (
          <>
            <div className="md:col-span-2"><Field label="Offer title"><input value={offer.title} onChange={(e) => setOffer({ ...offer, title: e.target.value })} placeholder="Festive making-charge offer" /></Field></div>
            <Field label="Type">
              <select value={offer.discountType} onChange={(e) => setOffer({ ...offer, discountType: e.target.value })}>
                <option value="PERCENT">Percent</option>
                <option value="FLAT">Flat ₹</option>
              </select>
            </Field>
            <Field label="Value"><input required type="number" min={1} value={offer.discountValue} onChange={(e) => setOffer({ ...offer, discountValue: e.target.value })} /></Field>
            <Field label="Valid days"><input type="number" min={1} max={60} value={offer.validDays} onChange={(e) => setOffer({ ...offer, validDays: e.target.value })} /></Field>
            <Field label="Max ₹ (optional)"><input type="number" min={1} value={offer.maxDiscount} onChange={(e) => setOffer({ ...offer, maxDiscount: e.target.value })} /></Field>
          </>
        )}
        <div className="md:col-span-6"><button className="gold-button">{t("createCampaign")}</button></div>
      </form>

      <div className="space-y-4">
        {campaigns.map((c) => {
          const r = results[c.id];
          let stages: string[] = [];
          try { stages = JSON.parse(c.segmentJson).stages || []; } catch { /* ignore */ }
          return (
            <article key={c.id} className="card space-y-3 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-serif text-2xl">{c.name}</h2>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <Badge>{c.templateType}</Badge>
                    <Badge tone={c.status === "SENT" ? "green" : c.status === "PARTIAL" ? "amber" : "stone"}>{c.status}</Badge>
                    <Badge tone="stone">{stages.length ? stages.join(", ") : "All opted-in"}</Badge>
                    {c.offers.map((o) => <Badge key={o.id} tone="amber">{o.code} · {o.discountType === "PERCENT" ? `${o.discountValue}%` : inr(o.discountValue)} · till {fmtDate(o.validUntil)}</Badge>)}
                  </div>
                </div>
                {c.status !== "SENT" && (
                  <button className="gold-button" disabled={quality?.mode === "PAUSED"} onClick={() => send(c.id)}>
                    {c.status === "PARTIAL" ? "Send remaining" : provider === "mock" ? t("sendMockWhatsApp") : t("sendWhatsApp")}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-3 text-sm md:grid-cols-7">
                <div><div className="eyebrow">Sent</div><div className="font-serif text-2xl">{c.messagesSent}</div></div>
                <div><div className="eyebrow">Read</div><div className="font-serif text-2xl">{c.messagesRead}</div></div>
                <div><div className="eyebrow">Holds</div><div className="font-serif text-2xl">{c.holdsCreated}</div></div>
                <div><div className="eyebrow">Visits</div><div className="font-serif text-2xl">{c.visitsBooked}</div></div>
                <div><div className="eyebrow">Payments</div><div className="font-serif text-2xl">{c.paymentsCount}</div></div>
                <div><div className="eyebrow">Sales 14d</div><div className="font-serif text-2xl">{inr(c.salesWithin14d)}</div></div>
                <div><div className="eyebrow">Cost</div><div className="font-serif text-2xl">{inr(c.costAmount)}</div></div>
              </div>
              {r && (
                <div className="rounded-xl bg-[#faf4e8] p-3 text-sm">
                  Result: {r.sent} sent · {inr(r.cost)} cost · {r.skippedRecentlyMessaged} skipped (recently messaged) · {r.excludedNoConsent} excluded (no consent)
                  {r.heldBackForQuality ? ` · ${r.heldBackForQuality} held back (quality limit)` : ""}
                </div>
              )}
              {c.messages.length > 0 && (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Recipient</th><th>Customer</th><th>Status</th><th>Sent</th></tr></thead>
                    <tbody>{c.messages.map((m) => <tr key={m.id}><td>{m.recipient}</td><td>{m.customer?.name || "—"}</td><td>{m.status}</td><td>{fmtDateTime(m.sentAt)}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </article>
          );
        })}
        {campaigns.length === 0 && <div className="card p-6 text-sm text-stone-500">No campaigns yet.</div>}
      </div>
    </div>
  );
}
