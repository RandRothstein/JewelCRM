"use client";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, inr, fmtDate, fmtDateTime } from "@/lib/client";
import { Badge, Field, Notice, PageHeader } from "@/components/ui";
import { t } from "@/lib/i18n";

type Coupon = { id: string; code: string; value: number; status: string; expiresAt: string | null; usedInBill: string | null; qrDataUrl: string | null };
type Account = {
  id: string;
  points: number;
  tier: string;
  expiresAt: string | null;
  customer: { id: string; name: string; phone: string };
  coupons: Coupon[];
  ledger: { id: string; points: number; reason: string; reference: string | null; createdAt: string }[];
};

export default function LoyaltyPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [pointValue, setPointValue] = useState(1);
  const [maxRedeemPct, setMaxRedeemPct] = useState(50);
  const [value, setValue] = useState<Record<string, string>>({});
  const [coupon, setCoupon] = useState({ code: "", billNo: "", makingCharge: "" });
  const [points, setPoints] = useState({ customerId: "", billNo: "", makingCharge: "", points: "" });
  const [qr, setQr] = useState<Coupon | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await apiFetch<{ accounts: Account[]; pointValue: number; maxRedeemPct: number }>("/api/loyalty");
      setAccounts(d.accounts);
      setPointValue(d.pointValue);
      setMaxRedeemPct(d.maxRedeemPct);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function run(fn: () => Promise<string>) {
    setError(null);
    setMessage(null);
    try {
      setMessage(await fn());
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const issue = (a: Account) =>
    run(async () => {
      const c = await apiFetch<{ code: string; value: number }>("/api/loyalty", { method: "POST", json: { action: "issue", accountId: a.id, value: Number(value[a.id]), expiresInDays: 30 } });
      setValue({ ...value, [a.id]: "" });
      return `Coupon ${c.code} (${inr(c.value)}) issued to ${a.customer.name}.`;
    });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t("loyalty.eyebrow")}
        title={t("loyalty.title")}
        description={`Points are earned automatically when a bill is recorded, and can pay up to ${maxRedeemPct}% of the making charge (1 point = ${inr(pointValue)}). Coupons apply to making charges only.`}
      />
      <Notice error={error} message={message} />

      <section className="grid gap-5 lg:grid-cols-2">
        <form
          className="card grid gap-3 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const c = await apiFetch<{ code: string; value: number }>("/api/loyalty", { method: "POST", json: { action: "redeemCoupon", ...coupon, makingCharge: Number(coupon.makingCharge) } });
              setCoupon({ code: "", billNo: "", makingCharge: "" });
              return `Coupon ${c.code} redeemed for ${inr(c.value)} on bill ${coupon.billNo}.`;
            });
          }}
        >
          <div className="eyebrow">Redeem a coupon at the counter</div>
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Coupon code or QR text"><input required value={coupon.code} onChange={(e) => setCoupon({ ...coupon, code: e.target.value })} placeholder="JC-…" /></Field>
            <Field label="Jewel Master bill no"><input required value={coupon.billNo} onChange={(e) => setCoupon({ ...coupon, billNo: e.target.value })} /></Field>
            <Field label="Making charge ₹"><input required type="number" min={1} value={coupon.makingCharge} onChange={(e) => setCoupon({ ...coupon, makingCharge: e.target.value })} /></Field>
          </div>
          <button className="gold-button">Redeem coupon</button>
        </form>

        <form
          className="card grid gap-3 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = await apiFetch<{ redeemPoints: number; redeemInr: number }>("/api/loyalty", {
                method: "POST",
                json: { action: "redeemPoints", ...points, makingCharge: Number(points.makingCharge), points: Number(points.points) },
              });
              setPoints({ customerId: "", billNo: "", makingCharge: "", points: "" });
              return `${r.redeemPoints} points redeemed for ${inr(r.redeemInr)} off making.`;
            });
          }}
        >
          <div className="eyebrow">Redeem points against making</div>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Customer">
              <select required value={points.customerId} onChange={(e) => setPoints({ ...points, customerId: e.target.value })}>
                <option value="">Select…</option>
                {accounts.filter((a) => a.points > 0).map((a) => <option key={a.id} value={a.customer.id}>{a.customer.name} · {a.points} pts</option>)}
              </select>
            </Field>
            <Field label="Bill no"><input required value={points.billNo} onChange={(e) => setPoints({ ...points, billNo: e.target.value })} /></Field>
            <Field label="Making charge ₹"><input required type="number" min={1} value={points.makingCharge} onChange={(e) => setPoints({ ...points, makingCharge: e.target.value })} /></Field>
            <Field label="Points to use"><input required type="number" min={1} value={points.points} onChange={(e) => setPoints({ ...points, points: e.target.value })} /></Field>
          </div>
          <button className="gold-button">Redeem points</button>
        </form>
      </section>

      <div className="card table-wrap p-3">
        <table>
          <thead><tr><th>Customer</th><th>Tier</th><th>Points</th><th>Expires</th><th>Recent points</th><th>Recent coupons</th><th>Issue coupon</th></tr></thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td><a href={`/customers/${a.customer.id}`} className="font-semibold hover:underline">{a.customer.name}</a><div className="text-xs text-stone-500">{a.customer.phone}</div></td>
                <td><Badge>{a.tier}</Badge></td>
                <td className="font-serif text-xl">{a.points}</td>
                <td>{fmtDate(a.expiresAt)}</td>
                <td className="text-xs">
                  {a.ledger.length
                    ? a.ledger.map((l) => <div key={l.id} className={l.points < 0 ? "text-red-700" : ""}>{l.points > 0 ? "+" : ""}{l.points} · {l.reason}{l.reference ? ` · ${l.reference}` : ""}</div>)
                    : "—"}
                </td>
                <td className="text-xs">
                  {a.coupons.length
                    ? a.coupons.map((c) => (
                        <div key={c.id}>
                          <button className="font-semibold text-[#0f4c3a] hover:underline" onClick={() => setQr(c)}>{c.code}</button> · {inr(c.value)} · {c.status}
                          {c.usedInBill ? ` · bill ${c.usedInBill}` : ""}
                        </div>
                      ))
                    : "—"}
                </td>
                <td>
                  <div className="flex gap-2">
                    <input type="number" min={1} placeholder="₹ value" className="!w-28" value={value[a.id] || ""} onChange={(e) => setValue({ ...value, [a.id]: e.target.value })} />
                    <button className="gold-button whitespace-nowrap" disabled={!value[a.id]} onClick={() => issue(a)}>{t("issueCoupon")}</button>
                  </div>
                </td>
              </tr>
            ))}
            {accounts.length === 0 && <tr><td colSpan={7} className="text-center text-stone-500">No loyalty accounts yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {qr && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setQr(null)}>
          <div className="card w-72 space-y-3 p-6 text-center" onClick={(e) => e.stopPropagation()}>
            <div className="eyebrow">Coupon</div>
            <div className="font-serif text-2xl">{qr.code}</div>
            {qr.qrDataUrl && <img src={qr.qrDataUrl} alt={`QR code for ${qr.code}`} className="mx-auto h-40 w-40" />}
            <div className="text-sm">{inr(qr.value)} off making · {qr.status}</div>
            <div className="text-xs text-stone-500">Expires {fmtDateTime(qr.expiresAt)}</div>
            <button className="soft-button w-full" onClick={() => setQr(null)}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
