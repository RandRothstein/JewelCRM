"use client";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { t } from "@/lib/i18n";

export default function LoginPage() {
  const router = useRouter();
  const isDev = process.env.NODE_ENV !== "production";
  const [email, setEmail] = useState(isDev ? "owner@jewelcrm.local" : "");
  const [password, setPassword] = useState(isDev ? "Owner@123" : "");
  const [otp, setOtp] = useState("");
  const [method, setMethod] = useState<"TOTP" | "CODE" | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, otp: method ? otp : undefined }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "Login failed");
      return;
    }
    if (data.requiresOtp) {
      setMethod(data.method === "TOTP" ? "TOTP" : "CODE");
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <div className="grid min-h-screen place-items-center bg-[radial-gradient(circle_at_top,_#dcebe4,_#f4f7f5_58%)] p-6">
      <form onSubmit={onSubmit} className="card w-full max-w-md space-y-4 p-8">
        <div className="eyebrow">{t("appName")}</div>
        <h1 className="font-serif text-3xl">{t("login.title")}</h1>
        <p className="text-sm text-stone-500">{t("login.subtitle")}</p>
        <label className="block text-sm font-semibold">Email<input className="mt-1" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="block text-sm font-semibold">Password<input className="mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {method && (
          <>
            <div className="rounded-xl bg-[#faf4e8] px-3 py-2 text-sm">{method === "TOTP" ? t("login.totp") : t("login.otpSent")}</div>
            <label className="block text-sm font-semibold">Code<input className="mt-1" inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="6-digit code" /></label>
          </>
        )}
        {error && <div className="rounded-xl bg-[#fff1e8] px-3 py-2 text-sm text-[#8a3b16]">{error}</div>}
        <button className="gold-button w-full" disabled={loading}>{loading ? t("login.signingIn") : method ? t("login.verify") : t("login.continue")}</button>
        {isDev && <div className="text-xs text-stone-500">Demo: owner@jewelcrm.local / Owner@123</div>}
      </form>
    </div>
  );
}
