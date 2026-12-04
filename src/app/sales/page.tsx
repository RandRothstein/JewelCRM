"use client";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, inr, fmtDateTime } from "@/lib/client";
import { Badge, Field, Notice, PageHeader } from "@/components/ui";
import { t } from "@/lib/i18n";

type Sale = {
  id: string;
  externalRef: string;
  amount: number;
  isReturn: boolean;
  returnOfRef: string | null;
  category: string | null;
  source: string;
  couponCode: string | null;
  pointsEarned: number;
  campaignId: string | null;
  soldAt: string;
  customer: { id: string; name: string; phone: string } | null;
  cro: { name: string } | null;
};
type OpenEstimate = { id: string; total: number; offerCode: string | null; createdAt: string; customer: { name: string; phone: string } };
type NjmBillPreview = {
  billNo: string;
  soldAt: string;
  amount: number;
  cancelled: boolean;
  status: string;
  customerName: string | null;
  customerPhone: string | null;
  staff: string | null;
  category: string | null;
  productSkus: string[];
  weightGrams: number;
};
type LookupResult = {
  bill: NjmBillPreview;
  alreadyRecorded: boolean;
  customerMatch: boolean | null;
  estimateCustomerPhone: string | null;
};
type SyncSummary = {
  ranAt: string;
  billsCreated: number;
  returnsCreated: number;
  skipped: number;
  returnsSkippedNoOriginal: number;
  estimatesLinked: number;
  errors: string[];
  error?: string;
  alreadyRunning?: boolean;
};
type SyncStatus = {
  lastSyncAt: string | null;
  lastResult: SyncSummary | null;
};

function sourceLabel(s: Sale) {
  if (s.isReturn) return "Return";
  if (s.source === "ESTIMATE") return "Estimate";
  if (s.source === "NJM_SYNC" || s.source === "IMPORT") return "Jewel Master sync";
  return s.source;
}

export default function SalesPage() {
  const [sales, setSales] = useState<Sale[]>([]);
  const [estimates, setEstimates] = useState<OpenEstimate[]>([]);
  const [sync, setSync] = useState<SyncStatus>({ lastSyncAt: null, lastResult: null });
  const [role, setRole] = useState("");
  const [bill, setBill] = useState({ estimateId: "", billNo: "", couponCode: "" });
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await apiFetch<{ sales: Sale[]; estimates: OpenEstimate[]; sync: SyncStatus }>("/api/sales");
      setSales(d.sales);
      setEstimates(d.estimates);
      setSync(d.sync);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    apiFetch<{ role: string }>("/api/auth/me").then((d) => setRole(d.role)).catch(() => undefined);
  }, [load]);

  const management = role === "OWNER" || role === "MANAGER" || role === "SUPPORT";

  async function doLookup() {
    if (!bill.billNo.trim()) return;
    setError(null);
    setMessage(null);
    setLookup(null);
    setLookingUp(true);
    try {
      const res = await apiFetch<LookupResult>("/api/sales", {
        method: "POST",
        json: { action: "lookup", billNo: bill.billNo.trim(), estimateId: bill.estimateId || undefined },
      });
      setLookup(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLookingUp(false);
    }
  }

  async function recordFromEstimate(e: React.FormEvent) {
    e.preventDefault();
    if (!canRecord) return;
    setError(null);
    setMessage(null);
    try {
      const r = await apiFetch<{ pointsEarned?: number }>("/api/sales", {
        method: "POST",
        json: { action: "fromEstimate", estimateId: bill.estimateId, billNo: bill.billNo.trim(), couponCode: bill.couponCode || undefined },
      });
      setBill({ estimateId: "", billNo: "", couponCode: "" });
      setLookup(null);
      setMessage(`Bill recorded from Jewel Master · ${r.pointsEarned || 0} loyalty points earned.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function syncNow() {
    setError(null);
    setMessage(null);
    setSyncing(true);
    try {
      const s = await apiFetch<SyncSummary>("/api/sales", { method: "POST", json: { action: "sync" } });
      if (s.alreadyRunning) {
        setMessage("A Jewel Master sync is already running.");
      } else {
        setMessage(
          `Synced from Jewel Master: ${s.billsCreated} bill(s), ${s.returnsCreated} return(s)` +
            (s.estimatesLinked ? `, ${s.estimatesLinked} estimate(s) linked` : "") +
            (s.skipped ? `, ${s.skipped} already recorded` : "") +
            "."
        );
      }
      load();
    } catch (e) {
      setError((e as Error).message);
      load();
    } finally {
      setSyncing(false);
    }
  }

  const canRecord = Boolean(
    bill.estimateId &&
      lookup &&
      !lookup.alreadyRecorded &&
      !lookup.bill.cancelled &&
      lookup.bill.amount > 0 &&
      lookup.customerMatch !== false
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t("sales.eyebrow")}
        title={t("sales.title")}
        description="Bills and returns are pulled directly from Jewel Master — look up a bill against an open estimate, or let the background sync bring in new bills and returns."
      />
      <Notice error={error} message={message} />

      {management && (
        <section className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <div className="space-y-1">
            <div>
              Last synced from Jewel Master{" "}
              <strong>{sync.lastSyncAt ? fmtDateTime(sync.lastSyncAt) : "never"}</strong>
              {sync.lastResult && !sync.lastResult.error && (
                <>
                  {" "}
                  · {sync.lastResult.billsCreated} bill(s), {sync.lastResult.returnsCreated} return(s)
                </>
              )}
            </div>
            {sync.lastResult?.error && <div className="text-xs text-red-700">Last run error: {sync.lastResult.error}</div>}
          </div>
          <button className="soft-button whitespace-nowrap" disabled={syncing} onClick={syncNow}>
            {syncing ? "Syncing…" : "Sync now"}
          </button>
        </section>
      )}

      <section className="card grid gap-4 p-5">
        <div className="eyebrow">Record bill against an estimate</div>
        <form className="grid gap-3" onSubmit={recordFromEstimate}>
          <Field label="Open estimate">
            <select
              required
              value={bill.estimateId}
              onChange={(e) => {
                setBill({ ...bill, estimateId: e.target.value });
                setLookup(null);
              }}
            >
              <option value="">Select…</option>
              {estimates.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.customer.name} · {inr(e.total)} · {fmtDateTime(e.createdAt)}
                  {e.offerCode ? ` · ${e.offerCode}` : ""}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Jewel Master bill no">
              <div className="flex gap-2">
                <input
                  required
                  value={bill.billNo}
                  onChange={(e) => {
                    setBill({ ...bill, billNo: e.target.value });
                    setLookup(null);
                  }}
                />
                <button
                  type="button"
                  className="soft-button whitespace-nowrap"
                  disabled={!bill.billNo.trim() || lookingUp}
                  onClick={doLookup}
                >
                  {lookingUp ? "Looking up…" : "Look up"}
                </button>
              </div>
            </Field>
            <Field label="Coupon used">
              <input value={bill.couponCode} onChange={(e) => setBill({ ...bill, couponCode: e.target.value })} placeholder="Optional" />
            </Field>
            <div className="flex items-end">
              <button className="gold-button w-full" disabled={!canRecord}>
                Record bill
              </button>
            </div>
          </div>
        </form>

        {lookup && (
          <div className="rounded-xl border border-[#e7dbc5] bg-[#faf4e8] p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold">
                Bill {lookup.bill.billNo} · {inr(lookup.bill.amount)}
              </div>
              <div className="flex flex-wrap gap-2">
                {lookup.bill.cancelled && <Badge tone="red">Cancelled in Jewel Master</Badge>}
                {lookup.alreadyRecorded && <Badge tone="amber">Already recorded</Badge>}
                {lookup.customerMatch === true && <Badge tone="green">Customer matches</Badge>}
                {lookup.customerMatch === false && <Badge tone="red">Customer mismatch</Badge>}
                {lookup.customerMatch === null && bill.estimateId && <Badge tone="stone">No phone on bill</Badge>}
              </div>
            </div>
            <div className="mt-2 grid gap-2 text-xs text-stone-600 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <span className="text-stone-400">Date:</span> {fmtDateTime(lookup.bill.soldAt)}
              </div>
              <div>
                <span className="text-stone-400">Customer:</span> {lookup.bill.customerName || "—"}
                {lookup.bill.customerPhone ? ` (${lookup.bill.customerPhone})` : ""}
              </div>
              <div>
                <span className="text-stone-400">Staff:</span> {lookup.bill.staff || "—"}
              </div>
              <div>
                <span className="text-stone-400">Tags:</span>{" "}
                {lookup.bill.productSkus.length ? lookup.bill.productSkus.join(", ") : "—"}
              </div>
            </div>
          </div>
        )}
      </section>

      <section className="card table-wrap p-3">
        <div className="eyebrow p-3">Recorded bills · {sales.length}</div>
        <table>
          <thead>
            <tr>
              <th>Bill</th>
              <th>Customer</th>
              <th>CRO</th>
              <th>Amount</th>
              <th>Points</th>
              <th>Source</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            {sales.map((s) => (
              <tr key={s.id}>
                <td className="font-semibold">
                  {s.externalRef}
                  {s.isReturn && <div className="text-xs font-normal text-red-700">Return of {s.returnOfRef}</div>}
                  {s.couponCode && <div className="text-xs font-normal text-stone-500">Coupon {s.couponCode}</div>}
                </td>
                <td>{s.customer ? <a className="hover:underline" href={`/customers/${s.customer.id}`}>{s.customer.name}</a> : "—"}</td>
                <td>{s.cro?.name || "—"}</td>
                <td className={s.isReturn ? "text-red-700" : ""}>
                  {s.isReturn ? "−" : ""}
                  {inr(s.amount)}
                </td>
                <td>{s.pointsEarned || "—"}</td>
                <td>
                  <Badge tone={s.isReturn ? "red" : s.campaignId ? "green" : "stone"}>
                    {sourceLabel(s)}
                    {s.campaignId ? " · campaign" : ""}
                  </Badge>
                </td>
                <td>{fmtDateTime(s.soldAt)}</td>
              </tr>
            ))}
            {sales.length === 0 && (
              <tr>
                <td colSpan={7} className="text-center text-stone-500">
                  No bills recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
