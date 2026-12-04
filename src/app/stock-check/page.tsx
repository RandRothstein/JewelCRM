"use client";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, fmtDateTime } from "@/lib/client";
import { Badge, Notice, PageHeader } from "@/components/ui";
import { t } from "@/lib/i18n";

type Mismatch = { id: string; expectedQty: number; actualQty: number; resolved: boolean; product: { name: string; sku: string } | null };
type Check = { id: string; startedAt: string; completedAt: string | null; notes: string | null; performedBy: { name: string }; mismatches: Mismatch[] };
type Rack = { id: string; code: string; name: string; products: { id: string; sku: string; name: string; stockQty: number }[] };

export default function StockCheckPage() {
  const [checks, setChecks] = useState<Check[]>([]);
  const [racks, setRacks] = useState<Rack[]>([]);
  const [provider, setProvider] = useState("mock");
  const [rackId, setRackId] = useState("");
  const [manual, setManual] = useState(false);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [me, setMe] = useState<string>("");

  const load = useCallback(async () => {
    try {
      const d = await apiFetch<{ checks: Check[]; racks: Rack[]; provider: string }>("/api/stock");
      setChecks(d.checks);
      setRacks(d.racks);
      setProvider(d.provider);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
    apiFetch<{ role: string }>("/api/auth/me").then((d) => setMe(d.role)).catch(() => undefined);
  }, [load]);

  const canApprove = me === "OWNER" || me === "MANAGER";
  const rack = racks.find((r) => r.id === rackId);

  async function submit(action: "start" | "manual") {
    setError(null);
    setMessage(null);
    try {
      const json =
        action === "manual"
          ? { action, rackId, counts: Object.fromEntries((rack?.products || []).map((p) => [p.sku, Number(counts[p.sku] ?? p.stockQty)])) }
          : { action, rackId };
      const c = await apiFetch<Check>("/api/stock", { method: "POST", json });
      setMessage(c.mismatches.length ? `Count recorded: ${c.mismatches.length} mismatch(es) need manager approval.` : "Count recorded: everything matches.");
      setManual(false);
      setCounts({});
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function approve(mismatchId: string) {
    setError(null);
    try {
      await apiFetch("/api/stock", { method: "POST", json: { action: "approve", mismatchId } });
      setMessage("Mismatch approved and stock quantity adjusted.");
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const open = checks.flatMap((c) => c.mismatches.filter((m) => !m.resolved).map((m) => ({ ...m, checkId: c.id })));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={t("stock.eyebrow")}
        title={t("stock.title")}
        description="Scan a rack with RFID or count it by hand, review mismatches, and let a manager approve adjustments to stock quantity."
      />
      <Notice error={error} message={message} />

      <div className="card space-y-4 p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <div className="flex-1">
            <div className="eyebrow mb-2">Start a check</div>
            <select value={rackId} onChange={(e) => { setRackId(e.target.value); setCounts({}); }}>
              <option value="">Select rack…</option>
              {racks.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name} · {r.products.length} SKUs</option>)}
            </select>
          </div>
          {provider === "mock" ? (
            <button className="gold-button" disabled={!rackId} onClick={() => submit("start")}>{t("scanRack")}</button>
          ) : (
            <div className="text-sm text-stone-500 md:max-w-xs">RFID reader connected: scan the rack with the handheld reader and the result appears below.</div>
          )}
          <button className="soft-button" disabled={!rackId} onClick={() => setManual(!manual)}>{t("manualCount")}</button>
        </div>

        {manual && rack && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>SKU</th><th>Product</th><th>Expected</th><th>Counted</th></tr></thead>
              <tbody>
                {rack.products.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono text-xs">{p.sku}</td>
                    <td>{p.name}</td>
                    <td>{p.stockQty}</td>
                    <td><input type="number" min={0} className="!w-24" value={counts[p.sku] ?? String(p.stockQty)} onChange={(e) => setCounts({ ...counts, [p.sku]: e.target.value })} /></td>
                  </tr>
                ))}
                {rack.products.length === 0 && <tr><td colSpan={4} className="text-center text-stone-500">No products on this rack.</td></tr>}
              </tbody>
            </table>
            <button className="gold-button mt-3" onClick={() => submit("manual")}>Submit count</button>
          </div>
        )}
      </div>

      <section className="card table-wrap p-3">
        <div className="eyebrow p-3">Unresolved mismatches · {open.length}</div>
        <table>
          <thead><tr><th>Product</th><th>Expected</th><th>Counted</th><th>Diff</th><th></th></tr></thead>
          <tbody>
            {open.map((m) => (
              <tr key={m.id}>
                <td><div className="font-semibold">{m.product?.name || "Unknown tag"}</div><div className="text-xs text-stone-500">{m.product?.sku}</div></td>
                <td>{m.expectedQty}</td>
                <td>{m.actualQty}</td>
                <td><Badge tone="red">{m.actualQty - m.expectedQty}</Badge></td>
                <td>{canApprove ? <button className="gold-button" onClick={() => approve(m.id)}>{t("approveAdjust")}</button> : <span className="text-xs text-stone-500">Awaiting manager</span>}</td>
              </tr>
            ))}
            {open.length === 0 && <tr><td colSpan={5} className="text-center text-stone-500">Nothing to review.</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="space-y-3">
        <div className="eyebrow">Recent checks</div>
        {checks.map((c) => (
          <div key={c.id} className="card flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
            <div><div className="font-semibold">{c.notes || "Stock check"}</div><div className="text-xs text-stone-500">{fmtDateTime(c.startedAt)} · {c.performedBy.name}</div></div>
            <Badge tone={c.completedAt ? "green" : "amber"}>{c.completedAt ? "Completed" : "Pending approval"}</Badge>
          </div>
        ))}
      </section>
    </div>
  );
}
