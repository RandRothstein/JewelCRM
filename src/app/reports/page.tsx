"use client";
import { useEffect, useState } from "react";
import { apiFetch, inr } from "@/lib/client";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { t } from "@/lib/i18n";

type Money = Record<string, number>;
type Report = {
  sales: {
    total: number;
    last30Days: number;
    mtd: number;
    lyMtd: number;
    mtdYoYPct: number | null;
    ytd: number;
    lyYtd: number;
    ytdYoYPct: number | null;
    lastMonth: number;
    avgBillValue: number;
    returnRatePct: number;
    totalWeightGrams: number;
    estimateConversionPct: number | null;
    count: number;
    returns: number;
    byCategory: Money;
    byCro: Money;
    byMonth: Money;
  };
  campaigns: { id: string; name: string; templateType: string; status: string; messagesSent: number; messagesRead: number; holdsCreated: number; visitsBooked: number; paymentsCount: number; salesWithin14d: number; costAmount: number }[];
  coupons: { date: string; redeemed: number; mismatches: number; rows: { code: string; value: number; billNo: string | null; status: "OK" | "MISMATCH"; issue: string | null }[] };
  stock: { slowMoverDays: number; totalUnits: number; slowValue: number; slowMovers: { id: string; sku: string; name: string; stockQty: number; ageDays: number; value: number }[] };
  feedback: { count: number; avgNps: number | null; npsScore: number | null; avgStore: number | null; avgStaff: number | null; avgCollection: number | null };
  customersByStage: Record<string, number>;
  estimates: { status: string; count: number; total: number }[];
};

function Breakdown({ title, data }: { title: string; data: Money }) {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, v]) => Math.abs(v)));
  return (
    <div className="card p-5">
      <div className="eyebrow">{title}</div>
      <div className="mt-3 space-y-2">
        {entries.length === 0 && <div className="text-sm text-stone-500">No data.</div>}
        {entries.map(([k, v]) => (
          <div key={k}>
            <div className="flex justify-between text-sm"><span>{k}</span><span className="font-semibold">{inr(v)}</span></div>
            <div className="mt-1 h-2 rounded-full bg-[#e3ece7]"><div className="h-2 rounded-full bg-gradient-to-r from-[#0f4c3a] to-[#c9a24d]" style={{ width: `${(Math.abs(v) / max) * 100}%` }} /></div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ReportsPage() {
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [couponDate, setCouponDate] = useState("");
  useEffect(() => {
    apiFetch<Report>(`/api/reports${couponDate ? `?couponDate=${couponDate}` : ""}`).then(setR).catch((e) => setError(e.message));
  }, [couponDate]);

  const kpi = (label: string, value: string, sub?: string) => (
    <div className="card p-5">
      <div className="eyebrow">{label}</div>
      <div className="mt-2 font-serif text-3xl">{value}</div>
      {sub && <div className="mt-1 text-xs text-stone-500">{sub}</div>}
    </div>
  );

  const fmtYoY = (pct: number | null) => (pct === null ? "No prior-year baseline" : `${pct >= 0 ? "+" : ""}${pct}% vs last year`);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={t("reports.eyebrow")} title={t("reports.title")} description="Sales, campaign performance, slow-moving stock and customer sentiment." />
      <Notice error={error} />
      {!r && !error && <div className="text-stone-500">Loading…</div>}
      {r && (
        <>
          <section className="grid gap-4 md:grid-cols-4">
            {kpi("Month till date (MTD)", inr(r.sales.mtd), fmtYoY(r.sales.mtdYoYPct))}
            {kpi("Last year MTD", inr(r.sales.lyMtd), "Same period last year")}
            {kpi("Year till date (YTD)", inr(r.sales.ytd), fmtYoY(r.sales.ytdYoYPct))}
            {kpi("Last year YTD", inr(r.sales.lyYtd), "Same period last year")}
          </section>
          <section className="grid gap-4 md:grid-cols-4">
            {kpi("Net sales (all time)", inr(r.sales.total), `Last month: ${inr(r.sales.lastMonth)}`)}
            {kpi("Last 30 days", inr(r.sales.last30Days), `${r.sales.count} bills`)}
            {kpi("Avg bill value", inr(r.sales.avgBillValue), `${r.sales.totalWeightGrams.toLocaleString("en-IN")}g net weight sold`)}
            {kpi("Returns & conversion", inr(r.sales.returns), `Return rate ${r.sales.returnRatePct}% · Est. conv. ${r.sales.estimateConversionPct === null ? "—" : `${r.sales.estimateConversionPct}%`}`)}
          </section>
          <section className="grid gap-4 lg:grid-cols-3">
            <Breakdown title="Sales by category" data={r.sales.byCategory} />
            <Breakdown title="Sales by CRO" data={r.sales.byCro} />
            <Breakdown title="Sales by month" data={r.sales.byMonth} />
          </section>

          <section className="card table-wrap p-3">
            <div className="eyebrow p-3">Campaign performance</div>
            <table>
              <thead><tr><th>Campaign</th><th>Type</th><th>Status</th><th>Sent</th><th>Read</th><th>Holds</th><th>Visits</th><th>Payments</th><th>Sales 14d</th><th>Cost</th></tr></thead>
              <tbody>
                {r.campaigns.map((c) => (
                  <tr key={c.id}><td className="font-semibold">{c.name}</td><td>{c.templateType}</td><td><Badge tone={c.status === "SENT" ? "green" : "stone"}>{c.status}</Badge></td><td>{c.messagesSent}</td><td>{c.messagesRead}</td><td>{c.holdsCreated}</td><td>{c.visitsBooked}</td><td>{c.paymentsCount}</td><td>{inr(c.salesWithin14d)}</td><td>{inr(c.costAmount)}</td></tr>
                ))}
                {r.campaigns.length === 0 && <tr><td colSpan={10} className="text-center text-stone-500">No campaigns.</td></tr>}
              </tbody>
            </table>
          </section>

          <section className="card table-wrap p-3">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="eyebrow">Coupons vs billing · {r.coupons.date} · {r.coupons.redeemed} redeemed · {r.coupons.mismatches} to check</div>
              <input type="date" className="!w-44" value={couponDate || r.coupons.date} onChange={(e) => setCouponDate(e.target.value)} />
            </div>
            <table>
              <thead><tr><th>Coupon</th><th>Value</th><th>Bill</th><th>Result</th></tr></thead>
              <tbody>
                {r.coupons.rows.map((c, i) => (
                  <tr key={`${c.code}-${i}`}><td className="font-semibold">{c.code}</td><td>{inr(c.value)}</td><td>{c.billNo || "—"}</td><td>{c.status === "OK" ? <Badge tone="green">Matches billing</Badge> : <Badge tone="red">{c.issue}</Badge>}</td></tr>
                ))}
                {r.coupons.rows.length === 0 && <tr><td colSpan={4} className="text-center text-stone-500">No coupons redeemed or billed on this day.</td></tr>}
              </tbody>
            </table>
          </section>

          <section className="card table-wrap p-3">
            <div className="eyebrow p-3">Slow movers (older than {r.stock.slowMoverDays} days) · {inr(r.stock.slowValue)} tied up · {r.stock.totalUnits} units in stock</div>
            <table>
              <thead><tr><th>SKU</th><th>Name</th><th>Qty</th><th>Age</th><th>Value</th></tr></thead>
              <tbody>
                {r.stock.slowMovers.map((p) => <tr key={p.id}><td>{p.sku}</td><td className="font-semibold">{p.name}</td><td>{p.stockQty}</td><td>{p.ageDays} days</td><td>{inr(p.value)}</td></tr>)}
                {r.stock.slowMovers.length === 0 && <tr><td colSpan={5} className="text-center text-stone-500">No slow movers.</td></tr>}
              </tbody>
            </table>
          </section>

          <section className="grid gap-4 md:grid-cols-5">
            {kpi("Feedback responses", String(r.feedback.count))}
            {kpi("NPS score", r.feedback.npsScore === null ? "—" : String(r.feedback.npsScore))}
            {kpi("Avg store", r.feedback.avgStore === null ? "—" : `${r.feedback.avgStore}/5`)}
            {kpi("Avg staff", r.feedback.avgStaff === null ? "—" : `${r.feedback.avgStaff}/5`)}
            {kpi("Avg collection", r.feedback.avgCollection === null ? "—" : `${r.feedback.avgCollection}/5`)}
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            <div className="card p-5">
              <div className="eyebrow">Customers by stage</div>
              <div className="mt-3 flex flex-wrap gap-2">{Object.entries(r.customersByStage).map(([k, v]) => <Badge key={k}>{k}: {v}</Badge>)}</div>
            </div>
            <div className="card p-5">
              <div className="eyebrow">Estimates</div>
              <div className="mt-3 flex flex-wrap gap-2">{r.estimates.map((e) => <Badge key={e.status} tone="stone">{e.status}: {e.count} · {inr(e.total)}</Badge>)}</div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
