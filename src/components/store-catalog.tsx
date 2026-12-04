"use client";
import { useState } from "react";

type P = { id: string; name: string; category: string; purity: string; weightGrams: number; price: number };
type HoldResult = { lockedPrice: number; expiresAt: string; depositAmount: number; depositPaymentUrl: string | null };

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function defaultSlot() {
  const d = new Date(Date.now() + 86400000);
  d.setHours(11, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function StoreCatalog({ token, products, needsContact }: { token: string; products: P[]; needsContact: boolean }) {
  const [held, setHeld] = useState<Record<string, HoldResult>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contact, setContact] = useState({ name: "", phone: "", whatsappConsent: false });
  const [visit, setVisit] = useState({ scheduledAt: defaultSlot(), note: "", productId: "" });
  const [booked, setBooked] = useState<string | null>(null);

  async function post<T>(path: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/store/${token}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, ...contact }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Something went wrong");
    return data as T;
  }

  async function hold(productId: string) {
    setError(null);
    setBusy(productId);
    try {
      const data = await post<HoldResult>("hold", { productId });
      setHeld((h) => ({ ...h, [productId]: data }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function book(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy("book");
    try {
      const data = await post<{ scheduledAt: string }>("book", { ...visit, scheduledAt: new Date(visit.scheduledAt).toISOString() });
      setBooked(new Date(data.scheduledAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      {needsContact && (
        <div className="grid gap-3 rounded-2xl bg-white/10 p-4 md:grid-cols-3">
          <input className="!bg-white text-[#292724]" placeholder="Your name" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
          <input className="!bg-white text-[#292724]" placeholder="Phone" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
          <label className="flex items-center gap-2 text-sm text-stone-200"><input type="checkbox" className="!w-auto" checked={contact.whatsappConsent} onChange={(e) => setContact({ ...contact, whatsappConsent: e.target.checked })} />WhatsApp updates OK</label>
        </div>
      )}
      {error && <div className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-800">{error}</div>}

      <div className="grid gap-4 md:grid-cols-2">
        {products.map((p) => {
          const h = held[p.id];
          return (
            <article key={p.id} className="rounded-3xl bg-[#fffdfa] p-5 text-[#292724]">
              <div className="eyebrow">{p.category}</div>
              <h3 className="mt-1 font-serif text-2xl">{p.name}</h3>
              <p className="text-sm text-stone-500">{p.purity} · {p.weightGrams}g</p>
              <div className="mt-3 text-2xl font-semibold">{inr(p.price)}</div>
              {h ? (
                <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
                  Held at {inr(h.lockedPrice)} until {new Date(h.expiresAt).toLocaleString("en-IN")}.
                  {h.depositAmount > 0 && <div className="mt-1">Deposit of {inr(h.depositAmount)} required{h.depositPaymentUrl && <> · <a className="font-semibold underline" href={h.depositPaymentUrl}>Pay deposit</a></>}.</div>}
                </div>
              ) : (
                <button className="gold-button mt-4 w-full" disabled={busy === p.id} onClick={() => hold(p.id)}>{busy === p.id ? "Reserving…" : "Hold for 24 hours"}</button>
              )}
            </article>
          );
        })}
        {products.length === 0 && <div className="text-stone-300">No pieces are available right now.</div>}
      </div>

      <form onSubmit={book} className="grid gap-3 rounded-3xl bg-[#fffdfa] p-5 text-[#292724] md:grid-cols-4">
        <div className="md:col-span-4">
          <h2 className="font-serif text-2xl">Book a showroom visit</h2>
          <p className="text-sm text-stone-500">Pick a time that suits you; we will confirm it on WhatsApp.</p>
        </div>
        <input type="datetime-local" required value={visit.scheduledAt} onChange={(e) => setVisit({ ...visit, scheduledAt: e.target.value })} />
        <select value={visit.productId} onChange={(e) => setVisit({ ...visit, productId: e.target.value })}>
          <option value="">Any piece</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input placeholder="Anything we should prepare?" value={visit.note} onChange={(e) => setVisit({ ...visit, note: e.target.value })} />
        {booked ? (
          <div className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">Requested for {booked}. We&apos;ll confirm shortly.</div>
        ) : (
          <button className="gold-button" disabled={busy === "book"}>{busy === "book" ? "Sending…" : "Request visit"}</button>
        )}
      </form>
    </div>
  );
}
