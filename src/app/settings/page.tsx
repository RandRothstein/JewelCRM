"use client";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, inr, fmtDateTime } from "@/lib/client";
import { Badge, Field, Notice, PageHeader } from "@/components/ui";
import { SecuritySettings } from "@/components/security-settings";
import { t } from "@/lib/i18n";

type Setting = { id: string; key: string; value: string; description: string | null };
type Rate = { id: string; purity: string; ratePerGram: number; effectiveAt: string };
type Providers = { whatsapp: string; payments: string; rfid: string; jobsScheduler: boolean };

const MANAGEMENT = ["OWNER", "MANAGER", "SUPPORT"];

export default function SettingsPage() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [rates, setRates] = useState<Rate[]>([]);
  const [role, setRole] = useState("");
  const [providers, setProviders] = useState<Providers | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [rate, setRate] = useState({ purity: "22K", ratePerGram: "" });
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await apiFetch<{ settings: Setting[]; rates: Rate[]; role: string; providers: Providers | null }>("/api/settings");
      setSettings(d.settings);
      setRates(d.rates);
      setRole(d.role);
      setProviders(d.providers);
      setDraft(Object.fromEntries(d.settings.map((s) => [s.key, s.value])));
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

  const save = (s: Setting) =>
    run(async () => {
      await apiFetch("/api/settings", { method: "POST", json: { key: s.key, value: draft[s.key] } });
      return `Saved ${s.key}.`;
    });

  const addRate = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      await apiFetch("/api/settings", { method: "POST", json: { type: "goldRate", ...rate } });
      setRate({ ...rate, ratePerGram: "" });
      return `${rate.purity} rate recorded.`;
    });
  };

  const runJobs = () =>
    run(async () => {
      const r = await apiFetch<Record<string, number | boolean>>("/api/jobs/followups", { method: "POST" });
      const parts = Object.entries(r).filter(([k, v]) => k !== "ok" && typeof v === "number" && v > 0).map(([k, v]) => `${k}: ${v}`);
      return parts.length ? `Jobs ran · ${parts.join(" · ")}` : "Jobs ran · nothing was due.";
    });

  const latest: Record<string, Rate> = {};
  for (const r of rates) if (!latest[r.purity]) latest[r.purity] = r;
  const management = MANAGEMENT.includes(role);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow={t("settings.eyebrow")} title={t("settings.title")} description={management ? "Gold rates drive every price in the CRM. Business rules below apply immediately." : "Your sign-in security."}>
        {management && <a href="/settings/costs" className="soft-button">{t("monthlyCosts")} →</a>}
      </PageHeader>
      <Notice error={error} message={message} />

      <SecuritySettings />

      {management && (
        <>
          <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <div className="eyebrow">Connections</div>
              {providers && (
                <div className="mt-2 flex flex-wrap gap-2 text-sm">
                  <Badge tone={providers.whatsapp === "mock" ? "amber" : "green"}>WhatsApp: {providers.whatsapp}</Badge>
                  <Badge tone={providers.payments === "mock" ? "amber" : "green"}>Payments: {providers.payments}</Badge>
                  <Badge tone={providers.rfid === "mock" ? "amber" : "green"}>RFID: {providers.rfid}</Badge>
                  <Badge tone={providers.jobsScheduler ? "green" : "stone"}>Scheduler: {providers.jobsScheduler ? "on" : "off (call the jobs URL)"}</Badge>
                </div>
              )}
              <p className="mt-2 text-xs text-stone-500">Switch providers with .env settings (see README). Jobs send follow-ups, reminders, NPS requests and expire holds, points and coupons.</p>
            </div>
            <button className="gold-button" onClick={runJobs}>{t("runJobs")}</button>
          </section>

          <section className="card space-y-4 p-5">
            <div className="eyebrow">{t("goldRate")}</div>
            <div className="flex flex-wrap gap-3 text-sm">
              {Object.values(latest).map((r) => <div key={r.id} className="rounded-xl bg-[#faf4e8] px-4 py-2"><strong>{r.purity}</strong> {inr(r.ratePerGram)}/g <span className="text-xs text-stone-500">· {fmtDateTime(r.effectiveAt)}</span></div>)}
            </div>
            <form onSubmit={addRate} className="grid gap-3 md:grid-cols-4">
              <Field label="Purity">
                <select value={rate.purity} onChange={(e) => setRate({ ...rate, purity: e.target.value })}>
                  {["24K", "22K", "18K", "14K"].map((p) => <option key={p}>{p}</option>)}
                </select>
              </Field>
              <Field label="Rate ₹/g"><input required type="number" min={1} step="0.01" value={rate.ratePerGram} onChange={(e) => setRate({ ...rate, ratePerGram: e.target.value })} /></Field>
              <div className="flex items-end"><button className="gold-button">Record rate</button></div>
            </form>
          </section>

          <section className="card table-wrap p-3">
            <div className="eyebrow p-3">Business rules</div>
            <table>
              <thead><tr><th>Key</th><th>Description</th><th>Value</th><th></th></tr></thead>
              <tbody>
                {settings.map((s) => (
                  <tr key={s.id}>
                    <td className="font-mono text-xs">{s.key}</td>
                    <td className="text-sm text-stone-500">{s.description || "—"}</td>
                    <td className="w-56">
                      {s.value === "true" || s.value === "false" ? (
                        <select value={draft[s.key] ?? s.value} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })}>
                          <option value="true">true</option>
                          <option value="false">false</option>
                        </select>
                      ) : (
                        <input value={draft[s.key] ?? s.value} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })} />
                      )}
                    </td>
                    <td><button className="soft-button" disabled={(draft[s.key] ?? s.value) === s.value} onClick={() => save(s)}>{t("save")}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
