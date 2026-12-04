"use client";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import { Field, Notice } from "@/components/ui";
import { t } from "@/lib/i18n";

export function SecuritySettings() {
  const [status, setStatus] = useState<{ enabled: boolean; phone: string | null } | null>(null);
  const [enroll, setEnroll] = useState<{ qrDataUrl: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<{ enabled: boolean; phone: string | null }>("/api/auth/totp").then(setStatus).catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function run(action: "setup" | "enable" | "disable") {
    setError(null);
    setMessage(null);
    try {
      const r = await apiFetch<{ qrDataUrl?: string; secret?: string }>("/api/auth/totp", { method: "POST", json: { action, code } });
      if (action === "setup" && r.qrDataUrl && r.secret) setEnroll({ qrDataUrl: r.qrDataUrl, secret: r.secret });
      if (action === "enable") {
        setEnroll(null);
        setMessage("Authenticator app enabled. You'll be asked for its code at sign-in.");
      }
      if (action === "disable") setMessage("Authenticator app removed. Sign-in codes will be sent to your phone instead.");
      setCode("");
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section className="card space-y-4 p-5">
      <div className="eyebrow">{t("security")}</div>
      <p className="text-sm text-stone-500">
        Owners and managers always use a second step at sign-in. With an authenticator app (Google Authenticator, Microsoft Authenticator, Authy) you don&apos;t depend on WhatsApp delivery.
        {status && !status.enabled && ` Without it, codes are sent to ${status.phone || "your phone (none on file)"}.`}
      </p>
      <Notice error={error} message={message} />
      {status?.enabled ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Authenticator app is on.</div>
          <div className="w-40"><Field label="Current code"><input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></Field></div>
          <button className="soft-button" disabled={code.length !== 6} onClick={() => run("disable")}>Turn off</button>
        </div>
      ) : enroll ? (
        <div className="flex flex-wrap items-start gap-6">
          <img src={enroll.qrDataUrl} alt="Authenticator setup QR code" className="h-48 w-48 rounded-xl border border-[#d7e2dc]" />
          <div className="space-y-3 text-sm">
            <div>1. Scan the QR code with your authenticator app.</div>
            <div>Can&apos;t scan? Enter this key: <code className="rounded bg-stone-100 px-2 py-1">{enroll.secret}</code></div>
            <div>2. Enter the 6-digit code it shows:</div>
            <div className="flex gap-2">
              <input className="!w-40" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} />
              <button className="gold-button" disabled={code.length !== 6} onClick={() => run("enable")}>Turn on</button>
            </div>
          </div>
        </div>
      ) : (
        <button className="gold-button" onClick={() => run("setup")}>Set up authenticator app</button>
      )}
    </section>
  );
}
