"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Gem, LayoutDashboard, Users, Store, Boxes, Megaphone, CalendarDays, BarChart3, Settings, Menu, X, Target, HandCoins, MessageSquareHeart, Clock3, Receipt, Bell, WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { t, type MessageKey } from "@/lib/i18n";
import { flushOfflineQueue, queuedRequests, QUEUE_EVENT } from "@/lib/offline-queue";

const allNav = [
  ["/dashboard", "nav.dashboard", LayoutDashboard],
  ["/showroom", "nav.showroom", Store],
  ["/customers", "nav.customers", Users],
  ["/catalog", "nav.catalog", Gem],
  ["/sales", "nav.sales", Receipt],
  ["/campaigns", "nav.campaigns", Megaphone],
  ["/stock-check", "nav.stock", Boxes],
  ["/shifts", "nav.shifts", Clock3],
  ["/targets", "nav.targets", Target],
  ["/holds", "nav.holds", HandCoins],
  ["/bookings", "nav.bookings", CalendarDays],
  ["/loyalty", "nav.loyalty", Gem],
  ["/feedback", "nav.feedback", MessageSquareHeart],
  ["/reports", "nav.reports", BarChart3],
  ["/settings", "nav.settings", Settings],
] as const satisfies readonly (readonly [string, MessageKey, unknown])[];

type Note = { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };

function NotificationBell() {
  const [items, setItems] = useState<Note[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);

  const load = useCallback(() => {
    fetch("/api/notifications")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setItems(d.items);
        setUnread(d.unread);
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, [load]);

  async function markRead(id?: string) {
    await fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).catch(() => undefined);
    load();
  }

  return (
    <div className="relative">
      <button aria-label={t("shell.notifications")} className="relative rounded-full border border-[#d7e2dc] bg-white p-2.5 text-[#0f4c3a] transition hover:border-[#0f4c3a] hover:bg-[#edf5f1]" onClick={() => setOpen(!open)}>
        <Bell size={18} />
        {unread > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-[#c9a24d] px-1.5 text-[10px] font-bold text-[#092b21] shadow-sm">{unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 rounded-2xl border border-[#d7e2dc] bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <div className="eyebrow">{t("shell.notifications")}</div>
            {unread > 0 && <button className="text-xs font-semibold text-[#0f4c3a] hover:underline" onClick={() => markRead()}>{t("shell.markAllRead")}</button>}
          </div>
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {items.length === 0 && <div className="py-4 text-center text-sm text-[#5a6b63]">{t("shell.noNotifications")}</div>}
            {items.map((n) => (
              <Link
                key={n.id}
                href={n.link || "#"}
                onClick={() => {
                  setOpen(false);
                  if (!n.readAt) markRead(n.id);
                }}
                className={`block rounded-xl px-3 py-2 text-sm transition ${n.readAt ? "bg-[#f6f9f7] text-[#5a6b63]" : "border border-[#cbe0d5] bg-[#edf5f1] text-[#16241e]"}`}
              >
                <div className="font-semibold">{n.title}</div>
                <div className="text-xs">{n.body}</div>
                <div className="mt-1 text-[10px] text-[#6d7e76]">{new Date(n.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</div>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function OfflineBanner() {
  const [online, setOnline] = useState(true);
  const [queued, setQueued] = useState(0);
  const [note, setNote] = useState<string | null>(null);

  const sync = useCallback(async () => {
    const r = await flushOfflineQueue();
    if (r.synced) {
      setNote(t("shell.synced", { count: r.synced }));
      window.dispatchEvent(new Event("jewelcrm-synced"));
      setTimeout(() => setNote(null), 5000);
    }
  }, []);

  useEffect(() => {
    setOnline(navigator.onLine);
    setQueued(queuedRequests().length);
    const onQueue = (e: Event) => setQueued((e as CustomEvent<number>).detail);
    const goOnline = () => {
      setOnline(true);
      sync();
    };
    const goOffline = () => setOnline(false);
    window.addEventListener(QUEUE_EVENT, onQueue);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    if (navigator.onLine && queuedRequests().length) sync();
    return () => {
      window.removeEventListener(QUEUE_EVENT, onQueue);
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, [sync]);

  if (online && !queued && !note) return null;
  return (
    <div className={`border-b px-5 py-2 text-sm md:px-8 ${online ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
      <div className="mx-auto flex max-w-7xl items-center gap-3">
        {!online && <WifiOff size={16} />}
        <span>{!online ? t("shell.offline") : note || t("shell.queued", { count: queued })}</span>
        {online && queued > 0 && <button className="ml-auto font-semibold underline" onClick={sync}>{t("shell.syncNow")}</button>}
      </div>
    </div>
  );
}

export function AppShell({ children, role }: { children: React.ReactNode; role?: string }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [allowed, setAllowed] = useState<string[] | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setAllowed(d?.nav || null))
      .catch(() => setAllowed(null));
  }, [pathname]);

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
  }, []);

  if (pathname === "/login" || pathname.startsWith("/store/")) return <>{children}</>;

  const nav = allowed ? allNav.filter(([href]) => allowed.some((p) => href === p || href.startsWith(p))) : [];

  return (
    <div className="min-h-screen md:grid md:grid-cols-[250px_1fr]">
      <button className="fixed right-4 top-4 z-50 rounded-full bg-[#092b21] p-3 text-white shadow-lg ring-1 ring-[#c9a24d]/40 md:hidden" onClick={() => setOpen(!open)}>
        {open ? <X size={19} /> : <Menu size={19} />}
      </button>
      <aside className={`fixed inset-y-0 left-0 z-40 w-[250px] bg-gradient-to-b from-[#092b21] via-[#0c392c] to-[#07221a] text-white shadow-xl transition-transform md:sticky md:top-0 md:h-screen ${open ? "translate-x-0" : "-translate-x-full md:translate-x-0"}`}>
        <div className="flex items-center gap-3 border-b border-white/10 px-6 py-6">
          <div className="rounded-full bg-gradient-to-br from-[#d9b662] to-[#b58932] p-2 text-[#092b21] shadow-md"><Gem size={20} /></div>
          <div>
            <div className="font-serif text-xl tracking-wide text-white">{t("appName")}</div>
            <div className="text-[10px] uppercase tracking-[.2em] text-[#e0c482]">{t("shell.tagline")}</div>
          </div>
        </div>
        <nav className="max-h-[calc(100vh-140px)] space-y-1 overflow-y-auto p-4">
          {nav.map(([href, label, Icon]) => {
            const active = pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setOpen(false)}
                className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition ${
                  active
                    ? "bg-gradient-to-r from-[#165e49] to-[#1d745a] text-white shadow-sm ring-1 ring-[#c9a24d]/45"
                    : "text-emerald-100/80 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon size={18} className={active ? "text-[#e5c985]" : "text-emerald-200/75"} />
                {t(label)}
              </Link>
            );
          })}
        </nav>
        <div className="absolute bottom-0 w-full border-t border-white/10 p-4">
          <form
            action="/api/auth/logout"
            method="post"
            onSubmit={() => {
              localStorage.removeItem("jewelcrm-showroom-cache");
              navigator.serviceWorker?.controller?.postMessage("clear-data");
            }}
          >
            <button className="w-full rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-left text-sm text-emerald-100/90 transition hover:border-[#c9a24d]/50 hover:bg-white/10">{t("shell.signOut")} {role ? `· ${role}` : ""}</button>
          </form>
        </div>
      </aside>
      <main className="min-w-0">
        <header className="border-b border-[#d7e2dc] bg-white/90 px-5 py-4 backdrop-blur md:px-8">
          <div className="mx-auto flex max-w-7xl items-center justify-between pr-14 md:pr-0">
            <div>
              <div className="eyebrow">{t("shell.store")}</div>
              <div className="text-sm text-[#5a6b63]">{t("shell.workspace")}</div>
            </div>
            <NotificationBell />
          </div>
        </header>
        <OfflineBanner />
        <div className="mx-auto max-w-7xl p-5 md:p-8">{children}</div>
      </main>
    </div>
  );
}
