"use client";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, inr, fmtDateTime, isQueued } from "@/lib/client";
import { queuedRequests, QUEUE_EVENT } from "@/lib/offline-queue";
import { Badge, Field, Notice, PageHeader } from "@/components/ui";
import { t } from "@/lib/i18n";

type Product = { id: string; sku: string; name: string; purity: string; weightGrams: number; price: number };
type Visit = {
  id: string;
  startedAt: string;
  reason: string | null;
  customer: { id: string; name: string; phone: string; stage: string; whatsappOptIn: boolean };
  greeter: { name: string } | null;
  assignedCro: { id: string; name: string } | null;
  items: { id: string; product: { id: string; name: string; sku: string } }[];
  estimates: { id: string; total: number; discount: number; offerCode: string | null; saleLinks: { token: string }[] }[];
};
type Rack = { id: string; code: string; name: string; location: string | null };
type Cro = { id: string; name: string; rackId?: string | null; rackCode?: string | null; rackName?: string | null; openCount?: number };
type ShowroomData = { role?: string; visits: Visit[]; products: Product[]; cros: Cro[]; racks?: Rack[] };
type PendingStart = { clientRef: string; name?: string; phone?: string; reason?: string; startedAt: string };

const OUTCOMES = ["BOUGHT", "ESTIMATE", "BROWSE", "LEFT"];
const CACHE_KEY = "jewelcrm-showroom-cache";
const emptyForm = { name: "", phone: "", reason: "", whatsappConsent: false, rackId: "", assignedCroId: "" };

const newClientRef = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

function pendingStarts(): PendingStart[] {
  return queuedRequests()
    .filter((q) => q.url === "/api/visits" && (q.body as { action?: string })?.action === "start")
    .map((q) => q.body as PendingStart);
}

export default function ShowroomPage() {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [cros, setCros] = useState<Cro[]>([]);
  const [racks, setRacks] = useState<Rack[]>([]);
  const [role, setRole] = useState<string>("");
  const [pending, setPending] = useState<PendingStart[]>([]);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [discount, setDiscount] = useState<Record<string, string>>({});
  const [offerCode, setOfferCode] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<Record<string, string>>({});

  const apply = (d: ShowroomData) => {
    setVisits(d.visits);
    setProducts(d.products);
    setCros(d.cros);
    setRacks(d.racks || []);
    if (d.role) setRole(d.role);
  };

  const load = useCallback(async () => {
    setPending(pendingStarts());
    try {
      const d = await apiFetch<ShowroomData>("/api/visits?status=open");
      apply(d);
      setCachedAt(null);
      localStorage.setItem(CACHE_KEY, JSON.stringify({ at: new Date().toISOString(), data: d }));
    } catch (e) {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached) {
        const { at, data } = JSON.parse(cached) as { at: string; data: ShowroomData };
        apply(data);
        setCachedAt(at);
      } else {
        setError((e as Error).message);
      }
    }
  }, []);
  useEffect(() => {
    load();
    const refresh = () => load();
    const onQueue = () => setPending(pendingStarts());
    window.addEventListener("jewelcrm-synced", refresh);
    window.addEventListener(QUEUE_EVENT, onQueue);
    return () => {
      window.removeEventListener("jewelcrm-synced", refresh);
      window.removeEventListener(QUEUE_EVENT, onQueue);
    };
  }, [load]);

  async function run(fn: () => Promise<string | void>) {
    setError(null);
    setMessage(null);
    try {
      const msg = await fn();
      if (msg) setMessage(msg);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const post = (json: Record<string, unknown>) => apiFetch<Record<string, unknown>>("/api/visits", { method: "POST", json, offlineQueue: true });

  const start = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const r = await post({ action: "start", ...form, clientRef: newClientRef(), startedAt: new Date().toISOString() });
      setForm(emptyForm);
      if (isQueued(r)) return `Walk-in visit: ${t("queuedOffline")}`;
      const { visit, returning } = r as unknown as { visit: Visit; returning: boolean };
      return `${returning ? "Returning customer" : "Visit"} ${visit.customer.name} started${visit.assignedCro ? ` · assigned to ${visit.assignedCro.name}` : ""}.`;
    });
  };

  const act = (json: Record<string, unknown>, done: (r: Record<string, unknown>) => string) =>
    run(async () => {
      const r = await post(json);
      return isQueued(r) ? t("queuedOffline") : done(r);
    });

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={t("showroom.eyebrow")} title={t("showroom.title")} description={t("showroom.description")} />
      {cachedAt && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Showing the showroom as of {fmtDateTime(cachedAt)}. New actions are saved on this device until the connection returns.
        </div>
      )}
      <Notice error={error} message={message} />

      {(role === "GREETER" || role === "MANAGER" || role === "SUPPORT") && (
      <form onSubmit={start} className="card grid gap-4 p-5 md:grid-cols-6">
        <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-6">
          <div className="eyebrow">{role === "GREETER" ? "Greeter desk · new visit" : "New visit · counter & CRO assignment"}</div>
          {role === "MANAGER" && (
            <a href="/shifts" className="text-xs font-semibold text-[#0f4c3a] hover:underline">
              Manage CRO desks &amp; tasks →
            </a>
          )}
        </div>
        {role === "GREETER" && (
          <>
            <div className="md:col-span-2"><Field label="Name"><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><Field label="Phone"><input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91…" /></Field></div>
          </>
        )}
        <div className={role === "GREETER" ? "md:col-span-1" : "md:col-span-3"}>
          <Field label="Counter">
            <select value={form.rackId} onChange={(e) => setForm({ ...form, rackId: e.target.value, assignedCroId: "" })}>
              <option value="">Any counter</option>
              {racks.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
            </select>
          </Field>
        </div>
        <div className={role === "GREETER" ? "md:col-span-1" : "md:col-span-3"}>
          <Field label={t("assignCro")}>
            {(() => {
              const atCounter = form.rackId ? cros.filter((c) => c.rackId === form.rackId) : cros;
              const visibleCros = atCounter.length ? atCounter : cros;
              const selectedRack = racks.find((r) => r.id === form.rackId);
              return (
                <select value={form.assignedCroId} onChange={(e) => setForm({ ...form, assignedCroId: e.target.value })}>
                  <option value="">{selectedRack ? `Auto (${selectedRack.code})` : t("autoAssign")}</option>
                  {visibleCros.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}{c.rackCode ? ` · ${c.rackCode}` : ""}{typeof c.openCount === "number" ? ` (${c.openCount})` : ""}
                    </option>
                  ))}
                </select>
              );
            })()}
          </Field>
        </div>
        <div className="md:col-span-4"><Field label="Reason for visit"><input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Wedding shopping, gifting, repair…" /></Field></div>
        {role === "GREETER" && (
          <label className="flex items-end gap-2 pb-3 text-sm md:col-span-1">
            <input type="checkbox" className="!w-auto" checked={form.whatsappConsent} onChange={(e) => setForm({ ...form, whatsappConsent: e.target.checked })} />
            {t("whatsappConsent")}
          </label>
        )}
        <div className={role === "GREETER" ? "flex items-end md:col-span-1" : "flex items-end md:col-span-2"}><button className="gold-button w-full">{t("startVisit")}</button></div>
      </form>
      )}

      <section className="space-y-4">
        <div className="eyebrow">{t("openVisits")} · {visits.length + pending.length}</div>
        {pending.map((p) => (
          <article key={p.clientRef} className="card flex flex-wrap items-center justify-between gap-3 border-dashed p-5">
            <div>
              <div className="font-serif text-2xl">{p.name || "Walk-in"}</div>
              <div className="text-xs text-stone-500">{p.phone ? `${p.phone} · ` : ""}checked in {fmtDateTime(p.startedAt)}</div>
              <div className="mt-1 text-sm text-stone-600">{p.reason || "No reason recorded"}</div>
            </div>
            <Badge tone="amber">Waiting to sync</Badge>
          </article>
        ))}
        {visits.length === 0 && pending.length === 0 && <div className="card p-6 text-sm text-stone-500">No open visits right now.</div>}
        {visits.map((v) => (
          <article key={v.id} className="card space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                {role === "GREETER" ? (
                  <div className="font-serif text-2xl">{v.customer.name}</div>
                ) : (
                  <a href={`/customers/${v.customer.id}`} className="font-serif text-2xl hover:underline">{v.customer.name}</a>
                )}
                <div className="text-xs text-stone-500">{v.customer.phone} · since {fmtDateTime(v.startedAt)}</div>
                <div className="mt-1 text-sm text-stone-600">{v.reason || "No reason recorded"}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{v.customer.stage}</Badge>
                {v.customer.whatsappOptIn && <Badge tone="green">WhatsApp opt-in</Badge>}
                <Badge tone="stone">CRO: {v.assignedCro?.name || "Unassigned"}</Badge>
              </div>
            </div>

            {(role === "SALES_CRO" || role === "SUPPORT") && (
              <>
                <div>
                  <div className="eyebrow mb-2">Pieces viewed</div>
                  {v.items.length === 0 ? <div className="text-sm text-stone-500">None yet.</div> : (
                    <div className="flex flex-wrap gap-2">{v.items.map((i) => <Badge key={i.id} tone="stone">{i.product.name} · {i.product.sku}</Badge>)}</div>
                  )}
                  <div className="mt-3 flex gap-2">
                    <select value={pick[v.id] || ""} onChange={(e) => setPick({ ...pick, [v.id]: e.target.value })}>
                      <option value="">Select a product…</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.purity} · {p.weightGrams}g · {inr(p.price)}</option>)}
                    </select>
                    <button
                      className="soft-button whitespace-nowrap"
                      disabled={!pick[v.id]}
                      onClick={() => act({ action: "addProduct", visitId: v.id, productId: pick[v.id] }, () => { setPick({ ...pick, [v.id]: "" }); return "Product added to visit."; })}
                    >
                      {t("addProduct")}
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 border-t border-[#e3ece7] pt-4 md:grid-cols-2">
                  <div>
                    <div className="eyebrow mb-2">Estimate (live gold rate)</div>
                    {v.estimates.map((e) => (
                      <div key={e.id} className="mb-2 rounded-xl bg-[#faf4e8] p-3 text-sm">
                        Total <strong>{inr(e.total)}</strong>{e.discount > 0 && ` (after ${inr(e.discount)} ${e.offerCode ? `offer ${e.offerCode}` : "discount"})`}
                        {e.saleLinks[0] && <> · <a className="font-semibold text-[#0f4c3a]" href={`/store/${e.saleLinks[0].token}`} target="_blank">Customer link</a></>}
                      </div>
                    ))}
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input type="number" min={0} placeholder="Staff discount ₹" value={discount[v.id] || ""} onChange={(e) => setDiscount({ ...discount, [v.id]: e.target.value })} />
                      <input placeholder="or offer code" value={offerCode[v.id] || ""} onChange={(e) => setOfferCode({ ...offerCode, [v.id]: e.target.value })} />
                      <button
                        className="gold-button whitespace-nowrap sm:col-span-2"
                        disabled={v.items.length === 0}
                        onClick={() =>
                          act({ action: "estimate", visitId: v.id, discount: Number(discount[v.id] || 0), offerCode: offerCode[v.id] || undefined }, (r) => `Estimate created: ${inr(Number(r.total))}${r.offerCode ? ` with offer ${r.offerCode}` : ""}`)
                        }
                      >
                        {t("createEstimate")}
                      </button>
                    </div>
                    <div className="mt-1 text-xs text-stone-500">{t("offerHint")}</div>
                  </div>
                  <div>
                    <div className="eyebrow mb-2">{t("endVisit")}</div>
                    <div className="flex gap-2">
                      <select value={outcome[v.id] || ""} onChange={(e) => setOutcome({ ...outcome, [v.id]: e.target.value })}>
                        <option value="">{t("outcome")}…</option>
                        {OUTCOMES.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                      <button className="soft-button whitespace-nowrap" disabled={!outcome[v.id]} onClick={() => act({ action: "end", visitId: v.id, outcome: outcome[v.id] }, () => "Visit closed.")}>{t("endVisit")}</button>
                    </div>
                    {outcome[v.id] === "BOUGHT" && <div className="mt-2 text-xs text-stone-500">Look up the Jewel Master bill on the <a className="font-semibold text-[#0f4c3a]" href="/sales">Sales</a> page, or it will arrive with the next sync.</div>}
                  </div>
                </div>
              </>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
