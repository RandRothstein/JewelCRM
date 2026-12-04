import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getSession, type Session } from "@/lib/auth";
import { redirect } from "next/navigation";
import {
  IndianRupee,
  Users,
  AlertTriangle,
  CalendarDays,
  TrendingUp,
  TrendingDown,
  Sparkles,
  Store,
  Gem,
  Boxes,
  ArrowUpRight,
  Megaphone,
  Target,
  HandCoins,
  BarChart3,
  Clock3,
  Receipt,
  Settings,
} from "lucide-react";
import { t } from "@/lib/i18n";
import { roleLabel } from "@/lib/roles";
import { Badge, ProgressBar } from "@/components/ui";
import { ShiftPlanEditor } from "@/components/shift-plan-editor";

const FLOOR_ROLES = ["SALES_CRO", "GREETER"] as const;

function clock(d: Date) {
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export const dynamic = "force-dynamic";

type QuickAction = { href: string; label: string; icon: typeof Store };

function HeroBanner({
  session,
  rate,
  subtitle,
  quickActions,
}: {
  session: Session;
  rate: number;
  subtitle: string;
  quickActions: QuickAction[];
}) {
  return (
    <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#092b21] via-[#0f4c3a] to-[#15644d] p-6 text-white shadow-xl md:p-8">
      <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-[#c9a24d]/15 blur-3xl" />
      <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#c9a24d]/40 bg-white/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[.16em] text-[#f0d89d]">
            <span className="h-2 w-2 rounded-full bg-[#4ade80]" />
            {roleLabel(session.role)} dashboard · Live showroom pulse
          </div>
          <h1 className="mt-3 font-serif text-3xl tracking-tight text-white md:text-4xl">
            Good day, {session.name.split(" ")[0]}.
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-emerald-100/90">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-3.5 py-1.5 font-semibold text-white ring-1 ring-white/15">
              <Sparkles size={15} className="text-[#e5c985]" />
              22K Gold ₹{rate.toLocaleString("en-IN")}/g
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-emerald-100">
              {subtitle}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {quickActions.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white backdrop-blur transition hover:border-[#e5c985]/60 hover:bg-white/20"
            >
              <Icon size={14} className="text-[#e5c985]" />
              {label}
              <ArrowUpRight size={13} className="opacity-75" />
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

async function getFloorAvailability(now: Date) {
  const [currentShifts, openAssignments] = await Promise.all([
    prisma.staffShift.findMany({
      where: {
        plannedStart: { lte: now },
        plannedEnd: { gte: now },
        user: { active: true, role: { in: [...FLOOR_ROLES] } },
      },
      include: { user: true, rack: true },
      orderBy: { plannedStart: "asc" },
    }),
    prisma.visit.findMany({
      where: { endedAt: null, assignedCroId: { not: null } },
      select: { assignedCroId: true, startedAt: true, customer: { select: { name: true } } },
      orderBy: { startedAt: "asc" },
    }),
  ]);
  const shiftByUser = new Map<string, (typeof currentShifts)[number]>();
  for (const shift of currentShifts) {
    if (!shiftByUser.has(shift.userId)) shiftByUser.set(shift.userId, shift);
  }
  const visitsByCro = new Map<string, { name: string; startedAt: Date }[]>();
  for (const visit of openAssignments) {
    if (!visit.assignedCroId) continue;
    const list = visitsByCro.get(visit.assignedCroId) ?? [];
    list.push({ name: visit.customer.name, startedAt: visit.startedAt });
    visitsByCro.set(visit.assignedCroId, list);
  }
  const floor = [...shiftByUser.values()]
    .map((shift) => {
      const visits = shift.user.role === "GREETER" ? [] : (visitsByCro.get(shift.userId) ?? []);
      return { shift, visits, free: visits.length === 0 };
    })
    .sort((a, b) => Number(b.free) - Number(a.free) || a.shift.user.name.localeCompare(b.shift.user.name));
  const freeCount = floor.filter((p) => p.free).length;
  return { floor, freeCount, busyCount: floor.length - freeCount };
}

function floorStatus(visits: { name: string; startedAt: Date }[]) {
  if (visits.length === 0) return t("dashboard.free");
  return visits.length === 1
    ? t("dashboard.withCustomer", { customer: visits[0].name })
    : t("dashboard.withCustomers", { customer: visits[0].name, count: visits.length });
}

function FloorCard({
  floor,
  freeCount,
  busyCount,
}: {
  floor: Awaited<ReturnType<typeof getFloorAvailability>>["floor"];
  freeCount: number;
  busyCount: number;
}) {
  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="eyebrow">Right now</div>
          <h2 className="mt-1 font-serif text-2xl">{t("dashboard.freeFloor")}</h2>
        </div>
        <div className="text-right">
          <div className="font-serif text-4xl text-[#0f4c3a]">{freeCount.toLocaleString("en-IN")}</div>
          <div className="text-sm text-[#5a6b63]">{t("dashboard.free")} · {busyCount} busy</div>
        </div>
      </div>
      {floor.length > 0 && (
        <div className="mt-4 space-y-1.5">
          <ProgressBar value={freeCount} max={floor.length} />
          <div className="flex justify-between text-xs text-[#5a6b63]">
            <span>Floor availability</span>
            <span>{Math.round((freeCount / floor.length) * 100)}% available</span>
          </div>
        </div>
      )}
      <div className="mt-4 space-y-2">
        {floor.length === 0 && <div className="text-sm text-[#5a6b63]">{t("dashboard.noOneOnShift")}</div>}
        {floor.map(({ shift, visits, free }) => (
          <div key={shift.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#d7e2dc] bg-[#f8fbf9] px-4 py-3 text-sm transition hover:border-[#b8cdc2]">
            <div className="min-w-0">
              <div className="font-semibold">{shift.user.name} <span className="font-normal text-[#5a6b63]">· {roleLabel(shift.user.role)}</span></div>
              <div className="text-[#5a6b63]">
                {shift.task || "Floor"}{shift.rack ? ` · ${shift.rack.code} ${shift.rack.name}` : ""} · {clock(shift.plannedStart)}–{clock(shift.plannedEnd)}
                {visits.length > 0 && ` · ${t("dashboard.since", { time: clock(visits[0].startedAt) })}`}
              </div>
            </div>
            <Badge tone={free ? "green" : "amber"}>{floorStatus(visits)}</Badge>
          </div>
        ))}
      </div>
    </section>
  );
}

export default async function Dashboard() {
  const session = await getSession();
  if (!session || session.pending2fa) redirect("/login");

  const now = new Date();
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const month = startToday.toISOString().slice(0, 7);
  const rateRow = await prisma.goldRate.findFirst({ where: { purity: "22K" }, orderBy: { effectiveAt: "desc" } });
  const rate = rateRow?.ratePerGram || 0;

  // ── GREETER DASHBOARD ───────────────────────────────────────────────────
  if (session.role === "GREETER") {
    const [{ floor, freeCount, busyCount }, openVisits, requestedBookings] = await Promise.all([
      getFloorAvailability(now),
      prisma.visit.findMany({ where: { endedAt: null }, include: { customer: true, assignedCro: true }, orderBy: { startedAt: "desc" }, take: 15 }),
      prisma.booking.findMany({ where: { status: "REQUESTED" }, orderBy: { scheduledAt: "asc" }, take: 8 }),
    ]);

    return (
      <div className="space-y-7">
        <HeroBanner
          session={session}
          rate={rate}
          subtitle={`${freeCount} of ${floor.length} floor staff free right now`}
          quickActions={[
            { href: "/showroom", label: "Check-in walk-in", icon: Store },
            { href: "/bookings", label: "Bookings", icon: CalendarDays },
          ]}
        />
        <section className="grid gap-4 sm:grid-cols-3">
          <div className="card p-5"><div className="eyebrow">Open visits</div><div className="mt-2 font-serif text-3xl">{openVisits.length}</div></div>
          <div className="card p-5"><div className="eyebrow">Free CROs</div><div className="mt-2 font-serif text-3xl text-[#0f4c3a]">{freeCount}</div></div>
          <div className="card p-5"><div className="eyebrow">Pending bookings</div><div className="mt-2 font-serif text-3xl">{requestedBookings.length}</div></div>
        </section>
        <FloorCard floor={floor} freeCount={freeCount} busyCount={busyCount} />
        <section className="card p-6">
          <div className="flex items-center justify-between">
            <div>
              <div className="eyebrow">Today</div>
              <h2 className="mt-1 font-serif text-2xl">Pending visit requests</h2>
            </div>
            <Link href="/bookings" className="soft-button">Open bookings</Link>
          </div>
          <div className="mt-4 divide-y divide-[#e3ece7]">
            {requestedBookings.length === 0 && <div className="py-4 text-sm text-[#5a6b63]">No pending visit requests.</div>}
            {requestedBookings.map((b) => (
              <div key={b.id} className="flex items-center justify-between py-3 text-sm">
                <div>
                  <div className="font-semibold">{b.guestName}</div>
                  <div className="text-[#5a6b63]">{b.purpose || "Showroom visit"} · {clock(b.scheduledAt)}</div>
                </div>
                <Badge tone="gold">{b.status}</Badge>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  // ── SALES CRO DASHBOARD ─────────────────────────────────────────────────
  if (session.role === "SALES_CRO") {
    const [myVisits, myTarget, myHolds, myBookings] = await Promise.all([
      prisma.visit.findMany({ where: { endedAt: null, assignedCroId: session.userId }, include: { customer: true, items: true, estimates: true }, orderBy: { startedAt: "desc" } }),
      prisma.target.findFirst({ where: { userId: session.userId, month } }),
      prisma.hold.count({ where: { status: "ACTIVE" } }),
      prisma.booking.findMany({ where: { assignedToId: session.userId, status: { in: ["REQUESTED", "CONFIRMED"] }, scheduledAt: { gte: startToday } }, orderBy: { scheduledAt: "asc" }, take: 8 }),
    ]);

    const achieved = myTarget?.achieved || 0;
    const goal = myTarget?.goal || 0;
    const pct = goal > 0 ? Math.min(100, Math.round((achieved / goal) * 100)) : 0;

    return (
      <div className="space-y-7">
        <HeroBanner
          session={session}
          rate={rate}
          subtitle={`${myVisits.length} active ${myVisits.length === 1 ? "visit" : "visits"} assigned to you`}
          quickActions={[
            { href: "/showroom", label: "My floor visits", icon: Store },
            { href: "/sales", label: "Record bill", icon: Receipt },
            { href: "/holds", label: "Holds", icon: HandCoins },
            { href: "/targets", label: "My target", icon: Target },
          ]}
        />
        <section className="grid gap-4 sm:grid-cols-3">
          <div className="card p-5">
            <div className="eyebrow">My open visits</div>
            <div className="mt-2 font-serif text-3xl">{myVisits.length}</div>
          </div>
          <div className="card p-5">
            <div className="eyebrow">My monthly target ({month})</div>
            <div className="mt-2 font-serif text-3xl">₹{achieved.toLocaleString("en-IN")}</div>
            <div className="mt-2 space-y-1">
              <ProgressBar value={achieved} max={Math.max(1, goal)} />
              <div className="text-xs text-[#5a6b63]">{goal > 0 ? `${pct}% of ₹${goal.toLocaleString("en-IN")}` : "No target set"}</div>
            </div>
          </div>
          <div className="card p-5">
            <div className="eyebrow">Active holds · upcoming bookings</div>
            <div className="mt-2 font-serif text-3xl">{myHolds} · {myBookings.length}</div>
          </div>
        </section>
        <section className="card p-6">
          <div className="flex items-center justify-between">
            <div>
              <div className="eyebrow">Assigned to you</div>
              <h2 className="mt-1 font-serif text-2xl">Active customer visits</h2>
            </div>
            <Link href="/showroom" className="soft-button">Open showroom</Link>
          </div>
          <div className="mt-4 divide-y divide-[#e3ece7]">
            {myVisits.length === 0 && <div className="py-4 text-sm text-[#5a6b63]">No open visits assigned to you right now.</div>}
            {myVisits.map((v) => (
              <div key={v.id} className="flex items-center justify-between py-3 text-sm">
                <div>
                  <div className="font-semibold">{v.customer.name}</div>
                  <div className="text-[#5a6b63]">{v.reason || "Visit"} · {v.items.length} pieces · {v.estimates.length} estimates</div>
                </div>
                <Badge tone="green">Since {clock(v.startedAt)}</Badge>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  // ── MARKETING CRO DASHBOARD ─────────────────────────────────────────────
  if (session.role === "MARKETING_CRO") {
    const [campaigns, stageCounts, waQuality] = await Promise.all([
      prisma.campaign.findMany({ orderBy: { createdAt: "desc" }, take: 8 }),
      prisma.customer.groupBy({ by: ["stage"], _count: true }),
      prisma.setting.findUnique({ where: { key: "waQualityRating" } }),
    ]);
    const totalCustomers = stageCounts.reduce((s, r) => s + r._count, 0);
    const totalSent = campaigns.reduce((s, c) => s + c.messagesSent, 0);
    const totalSales14d = campaigns.reduce((s, c) => s + c.salesWithin14d, 0);

    return (
      <div className="space-y-7">
        <HeroBanner
          session={session}
          rate={rate}
          subtitle={`WhatsApp quality ${waQuality?.value || "85"}/100 · ${totalCustomers.toLocaleString("en-IN")} customers`}
          quickActions={[
            { href: "/campaigns", label: "Campaigns", icon: Megaphone },
            { href: "/customers", label: "Customer segments", icon: Users },
            { href: "/reports", label: "Campaign reports", icon: BarChart3 },
          ]}
        />
        <section className="grid gap-4 sm:grid-cols-3">
          <div className="card p-5"><div className="eyebrow">Recent messages sent</div><div className="mt-2 font-serif text-3xl">{totalSent}</div></div>
          <div className="card p-5"><div className="eyebrow">14d attributed sales</div><div className="mt-2 font-serif text-3xl">₹{totalSales14d.toLocaleString("en-IN")}</div></div>
          <div className="card p-5"><div className="eyebrow">WhatsApp quality</div><div className="mt-2 font-serif text-3xl">{waQuality?.value || "85"}/100</div></div>
        </section>
        <section className="card p-6">
          <div className="eyebrow">Audience stages</div>
          <div className="mt-3 flex flex-wrap gap-2">
            {stageCounts.map((s) => <Badge key={s.stage}>{s.stage}: {s._count}</Badge>)}
          </div>
        </section>
      </div>
    );
  }

  // ── MANAGER & OWNER / SUPPORT DASHBOARDS ────────────────────────────────
  const lastMonthDate = new Date(startToday.getFullYear(), startToday.getMonth() - 1, 1);
  const lastMonth = lastMonthDate.toISOString().slice(0, 7);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);
  const tomorrowEnd = new Date(tomorrow);
  tomorrowEnd.setHours(23, 59, 59, 999);

  const netSales = async (soldAt: { gte: Date; lt?: Date }) => {
    const rows = await prisma.saleImport.groupBy({ by: ["isReturn"], _sum: { amount: true }, where: { soldAt } });
    return rows.reduce((s, r) => s + (r.isReturn ? -1 : 1) * (r._sum.amount || 0), 0);
  };

  const isManager = session.role === "MANAGER";
  const [todaySales, monthSales, lastMonthSales, customers, openVisits, unhappy, otpPending, mismatches, tomorrowShifts, floorData, requestedBookings, planShifts, planUsers, planRacks] =
    await Promise.all([
      netSales({ gte: startToday }),
      netSales({ gte: new Date(`${month}-01`) }),
      netSales({ gte: new Date(`${lastMonth}-01`), lt: new Date(`${month}-01`) }),
      prisma.customer.count(),
      prisma.visit.findMany({ where: { endedAt: null }, include: { customer: true, assignedCro: true }, take: 8 }),
      prisma.feedback.findMany({ where: { OR: [{ nps: { lte: 6 } }, { bridal: true }], ownerReviewedAt: null }, include: { customer: true }, take: 5 }),
      prisma.otpAccessRequest.count({ where: { verifiedAt: null, expiresAt: { gt: new Date() } } }),
      prisma.stockMismatch.count({ where: { resolved: false } }),
      prisma.staffShift.findMany({ where: { plannedStart: { gte: tomorrow, lte: tomorrowEnd } }, include: { user: true, rack: true }, orderBy: { plannedStart: "asc" } }),
      getFloorAvailability(now),
      prisma.booking.count({ where: { status: "REQUESTED" } }),
      isManager
        ? prisma.staffShift.findMany({ where: { plannedEnd: { gte: now } }, include: { user: { select: { id: true, name: true, role: true } }, rack: true }, orderBy: { plannedStart: "asc" } })
        : Promise.resolve([]),
      isManager
        ? prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } })
        : Promise.resolve([]),
      isManager ? prisma.rack.findMany({ orderBy: { code: "asc" } }) : Promise.resolve([]),
    ]);

  const { floor, freeCount, busyCount } = floorData;
  const monthDeltaPct = lastMonthSales > 0 ? Math.round(((monthSales - lastMonthSales) / lastMonthSales) * 100) : null;
  const monthPacePct = lastMonthSales > 0 ? Math.min(100, Math.round((monthSales / lastMonthSales) * 100)) : monthSales > 0 ? 100 : 0;

  const stats = isManager
    ? [
        { label: "Open visits on floor", display: String(openVisits.length), icon: Store, accent: "bg-[#e6f2ed] text-[#0f4c3a]", sub: `${freeCount} of ${floor.length} staff free` },
        { label: "Stock mismatches", display: String(mismatches), icon: Boxes, accent: "bg-[#f5ebd4] text-[#7c5c19]", sub: mismatches > 0 ? "Needs manager approval" : "All racks reconciled" },
        { label: "Pending bookings", display: String(requestedBookings), icon: CalendarDays, accent: "bg-[#edf3ef] text-[#0f4c3a]", sub: "Waiting for confirmation" },
        { label: "Today's net sales", display: `₹${todaySales.toLocaleString("en-IN")}`, icon: IndianRupee, accent: "bg-[#e6f2ed] text-[#0f4c3a]", sub: `${customers.toLocaleString("en-IN")} total customers` },
      ]
    : [
        { label: "Today's net sales", display: `₹${todaySales.toLocaleString("en-IN")}`, icon: IndianRupee, accent: "bg-[#e6f2ed] text-[#0f4c3a]", sub: `${openVisits.length} active ${openVisits.length === 1 ? "visit" : "visits"} on floor` },
        { label: "This month (net)", display: `₹${monthSales.toLocaleString("en-IN")}`, icon: IndianRupee, accent: "bg-[#f5ebd4] text-[#7c5c19]", delta: monthDeltaPct, progress: { value: Math.max(0, monthSales), max: Math.max(1, lastMonthSales || monthSales || 1), label: `${monthPacePct}% of last month` } },
        { label: "Last month (net)", display: `₹${lastMonthSales.toLocaleString("en-IN")}`, icon: IndianRupee, accent: "bg-[#edf3ef] text-[#0f4c3a]", sub: "Previous month benchmark" },
        { label: "Customers", display: customers.toLocaleString("en-IN"), icon: Users, accent: "bg-[#e6f2ed] text-[#0f4c3a]", sub: `${requestedBookings} pending ${requestedBookings === 1 ? "booking" : "bookings"}` },
      ];

  const quickActions: QuickAction[] = isManager
    ? [
        { href: "/showroom", label: "Showroom", icon: Store },
        { href: "/shifts", label: "Shifts & desks", icon: Clock3 },
        { href: "/stock-check", label: "Stock check", icon: Boxes },
        { href: "/sales", label: "Sales import", icon: Receipt },
      ]
    : [
        { href: "/reports", label: "Reports", icon: BarChart3 },
        { href: "/feedback", label: "Feedback", icon: AlertTriangle },
        { href: "/targets", label: "Targets", icon: Target },
        { href: "/settings/costs", label: "Monthly costs", icon: Settings },
      ];

  return (
    <div className="space-y-7">
      <HeroBanner session={session} rate={rate} subtitle={`${freeCount} of ${floor.length} staff free right now`} quickActions={quickActions} />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map(({ label, display, icon: Icon, accent, sub, delta, progress }) => (
          <div className="card card-interactive relative overflow-hidden p-5" key={label}>
            <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#0f4c3a] via-[#1b7a5e] to-[#c9a24d]" />
            <div className="flex items-start justify-between gap-2">
              <div className={`rounded-2xl p-2.5 ${accent}`}><Icon size={19} /></div>
              {typeof delta === "number" && (
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${delta >= 0 ? "bg-[#e3f3ec] text-[#0f4c3a]" : "bg-red-100 text-red-700"}`}>
                  {delta >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                  {delta >= 0 ? `+${delta}%` : `${delta}%`}
                </span>
              )}
            </div>
            <div className="mt-4 font-serif text-3xl text-[#16241e]">{display}</div>
            <div className="mt-1 text-sm font-medium text-[#5a6b63]">{label}</div>
            {progress ? (
              <div className="mt-3 space-y-1.5">
                <ProgressBar value={progress.value} max={progress.max} />
                <div className="text-[11px] font-semibold text-[#5a6b63]">{progress.label}</div>
              </div>
            ) : (
              sub && <div className="mt-3 text-xs text-[#6d7e76]">{sub}</div>
            )}
          </div>
        ))}
      </section>

      <section className={`grid gap-5 ${isManager ? "" : "lg:grid-cols-2"}`}>
        <div className="card p-6">
          <div className="eyebrow">Waiting for you</div>
          <h2 className="mt-1 font-serif text-2xl">Approvals & alerts</h2>
          <div className="mt-4 space-y-2.5 text-sm">
            <div className="flex items-center justify-between rounded-xl border border-[#dce8e2] bg-[#f4f9f6] px-4 py-3">
              <span className="font-medium text-[#16241e]">Unhappy / bridal feedback</span>
              <Badge tone={unhappy.length > 0 ? "amber" : "green"}>{unhappy.length}</Badge>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-[#dce8e2] bg-[#f4f9f6] px-4 py-3">
              <span className="font-medium text-[#16241e]">OTP access requests</span>
              <Badge tone={otpPending > 0 ? "gold" : "stone"}>{otpPending}</Badge>
            </div>
            {isManager && (
              <>
                <Link href="/stock-check" className="flex items-center justify-between rounded-xl border border-[#dce8e2] bg-[#f4f9f6] px-4 py-3 transition hover:border-[#0f4c3a]/40 hover:bg-[#eaf4ef]">
                  <span className="font-medium text-[#16241e]">Stock mismatches</span>
                  <Badge tone={mismatches > 0 ? "red" : "green"}>{mismatches}</Badge>
                </Link>
                <Link href="/bookings" className="flex items-center justify-between rounded-xl border border-[#dce8e2] bg-[#f4f9f6] px-4 py-3 transition hover:border-[#0f4c3a]/40 hover:bg-[#eaf4ef]">
                  <span className="font-medium text-[#16241e]">Visit requests to confirm</span>
                  <Badge tone={requestedBookings > 0 ? "gold" : "stone"}>{requestedBookings}</Badge>
                </Link>
              </>
            )}
            <Link href="/settings/costs" className="flex items-center justify-between rounded-xl border border-[#e6d7b5] bg-[#faf4e6] px-4 py-3 transition hover:border-[#c9a24d]">
              <span className="font-medium text-[#16241e]">Monthly bill</span>
              <span className="font-semibold text-[#0f4c3a]">Open →</span>
            </Link>
          </div>
          {unhappy.length > 0 && (
            <div className="mt-5 space-y-2">
              {unhappy.map((f) => (
                <div key={f.id} className="rounded-xl border border-[#d7e2dc] bg-white p-3 text-sm">
                  <div className="font-semibold">{f.customer?.name || "Guest"} · NPS {f.nps}{f.bridal ? " · Bridal" : ""}</div>
                  <div className="text-[#5a6b63]">{f.comment || "No comment"}</div>
                </div>
              ))}
              <Link href="/feedback" className="inline-block text-sm font-semibold text-[#0f4c3a] hover:underline">Review feedback →</Link>
            </div>
          )}
        </div>

        {!isManager && (
          <div className="card p-6">
            <div className="flex items-center justify-between">
              <div>
                <div className="eyebrow">Tomorrow</div>
                <h2 className="mt-1 font-serif text-2xl">Shift plan</h2>
              </div>
              <div className="rounded-2xl bg-[#e6f2ed] p-2.5 text-[#0f4c3a]"><CalendarDays size={20} /></div>
            </div>
            <div className="mt-4 space-y-2">
              {tomorrowShifts.length === 0 && <div className="text-sm text-[#5a6b63]">No shifts scheduled yet.</div>}
              {tomorrowShifts.map((s) => (
                <div key={s.id} className="rounded-xl border border-[#d7e2dc] bg-[#f8fbf9] px-4 py-3 text-sm">
                  <div className="font-semibold">{s.user.name}</div>
                  <div className="text-[#5a6b63]">{s.task || "Floor"}{s.rack ? ` · ${s.rack.name}` : ""} · {s.plannedStart.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}–{s.plannedEnd.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {isManager && (
        <ShiftPlanEditor
          shifts={planShifts.map((s) => ({
            id: s.id,
            task: s.task,
            notes: s.notes,
            plannedStart: s.plannedStart.toISOString(),
            plannedEnd: s.plannedEnd.toISOString(),
            user: s.user,
            rack: s.rack ? { id: s.rack.id, code: s.rack.code, name: s.rack.name } : null,
          }))}
          users={planUsers}
          racks={planRacks}
        />
      )}

      {isManager && <FloorCard floor={floor} freeCount={freeCount} busyCount={busyCount} />}

      {isManager && (
        <section className="card p-6">
          <div className="flex items-center justify-between">
            <div>
              <div className="eyebrow">Right now</div>
              <h2 className="mt-1 font-serif text-2xl">Open visits</h2>
            </div>
            <Link href="/showroom" className="soft-button">Showroom</Link>
          </div>
          <div className="mt-4 divide-y divide-[#e3ece7]">
            {openVisits.length === 0 && <div className="py-4 text-sm text-[#5a6b63]">No active visits.</div>}
            {openVisits.map((v) => (
              <div key={v.id} className="flex items-center justify-between py-3 text-sm">
                <div>
                  <div className="font-semibold text-[#16241e]">{v.customer.name}</div>
                  <div className="text-[#5a6b63]">{v.reason || v.purpose || "Visit"} · {v.assignedCro?.name || "Unassigned"}</div>
                </div>
                <AlertTriangle className="text-[#c9a24d]" size={16} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
