import { requirePageRole } from "@/lib/page-auth";
import { hasRole, ROLE_GROUPS } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { roundMoney } from "@/lib/billing";
import {
  buildDashboardRevenueAnalytics,
  buildLiveOccupancyRooms,
  formatDashboardCurrency,
  shiftDateKey,
} from "@/lib/dashboard-analytics";
import { isMissingExtraSharingSchemaError } from "@/lib/extra-sharing";
import { getReportRange, reportDateKey } from "@/lib/reporting";
import RevenueAnalyticsCard from "@/components/dashboard/RevenueAnalyticsCard";
import LiveOccupancyCard from "@/components/dashboard/LiveOccupancyCard";
import {
  Users,
  BedDouble,
  TrendingUp,
  LogOut as DepartureIcon,
  LogIn as ArrivalIcon,
  Wallet,
} from "lucide-react";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await requirePageRole(ROLE_GROUPS.ALL_STAFF);
  const firstName = session?.user?.name?.split(" ")[0] ?? "there";
  const canViewReports = hasRole(session.user.role, ROLE_GROUPS.FINANCIAL_REPORTS);

  const todayKey = reportDateKey(new Date());
  const startKey = shiftDateKey(todayKey, -6);
  const todayRange = getReportRange(todayKey, todayKey);
  const sevenDayRange = getReportRange(startKey, todayKey);

  const [
    totalRooms,
    occupiedRooms,
    availableRooms,
    arrivalsToday,
    departuresToday,
    revenueAgg,
    allItemsAgg,
    allPaymentsAgg,
    payments7d,
    folioItems7d,
    activeRooms,
    activeRoomStays,
  ] = await Promise.all([
    prisma.room.count({ where: { isActive: true } }),
    prisma.room.count({ where: { isActive: true, status: "OCCUPIED" } }),
    prisma.room.count({
      where: { isActive: true, status: { in: ["AVAILABLE", "READY"] } },
    }),
    prisma.reservation.count({
      where: {
        checkInDate: { gte: todayRange.start, lt: todayRange.endExclusive },
        status: { in: ["CONFIRMED", "PENDING"] },
      },
    }),
    prisma.reservation.count({
      where: {
        checkOutDate: { gte: todayRange.start, lt: todayRange.endExclusive },
        status: "CHECKED_IN",
      },
    }),
    prisma.payment.aggregate({
      _sum: { amount: true },
      where: {
        createdAt: { gte: todayRange.start, lt: todayRange.endExclusive },
        status: "COMPLETED",
      },
    }),
    prisma.folioItem.aggregate({ _sum: { total: true } }),
    prisma.payment.aggregate({
      _sum: { amount: true },
      where: { status: "COMPLETED" },
    }),
    prisma.payment.findMany({
      where: {
        createdAt: { gte: sevenDayRange.start, lt: sevenDayRange.endExclusive },
        status: "COMPLETED",
      },
      select: {
        amount: true,
        createdAt: true,
        paymentMethod: { select: { name: true } },
      },
    }),
    prisma.folioItem.findMany({
      where: {
        createdAt: { gte: sevenDayRange.start, lt: sevenDayRange.endExclusive },
      },
      select: {
        type: true,
        total: true,
        createdAt: true,
      },
    }),
    prisma.room.findMany({
      relationLoadStrategy: "join",
      where: { isActive: true },
      include: { roomType: { select: { name: true } } },
      orderBy: { number: "asc" },
    }),
    prisma.reservationRoom.findMany({
      where: { reservation: { status: "CHECKED_IN" } },
      include: {
        reservation: {
          select: {
            code: true,
            guest: { select: { fullName: true } },
          },
        },
      },
      orderBy: { reservation: { checkInDate: "desc" } },
    }),
  ]);

  const extraByRoom = new Map<string, number>();
  try {
    const activeExtraCharges = await prisma.extraSharingCharge.findMany({
      where: {
        status: "ACTIVE",
        reservation: { status: "CHECKED_IN" },
      },
      select: { roomId: true, additionalGuests: true },
    });
    for (const charge of activeExtraCharges) {
      extraByRoom.set(
        charge.roomId,
        (extraByRoom.get(charge.roomId) ?? 0) + charge.additionalGuests
      );
    }
  } catch (error) {
    if (!isMissingExtraSharingSchemaError(error)) {
      throw error;
    }
  }

  const todaysRevenue = roundMoney(Number(revenueAgg._sum.amount ?? 0));
  const outstandingBalance = roundMoney(
    Math.max(
      0,
      Number(allItemsAgg._sum.total ?? 0) - Number(allPaymentsAgg._sum.amount ?? 0)
    )
  );
  const occupancyPct = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0;

  const revenueAnalytics = buildDashboardRevenueAnalytics({
    startKey,
    payments: payments7d,
    folioItems: folioItems7d,
  });

  const occupancyRooms = buildLiveOccupancyRooms({
    rooms: activeRooms,
    activeRoomStays,
    extraByRoom,
  });

  const kpis = [
    {
      label: "Occupancy",
      value: `${occupancyPct}%`,
      sub: `${occupiedRooms} of ${totalRooms} rooms occupied`,
      icon: Users,
      color: "text-navy-500",
      bg: "bg-navy-50",
    },
    {
      label: "Today's Revenue",
      value: formatDashboardCurrency(todaysRevenue),
      sub: "Payments received today",
      icon: TrendingUp,
      color: "text-success",
      bg: "bg-success-bg",
    },
    {
      label: "Available Rooms",
      value: String(availableRooms),
      sub: `of ${totalRooms} total rooms`,
      icon: BedDouble,
      color: "text-info",
      bg: "bg-info-bg",
    },
    {
      label: "Expected Arrivals",
      value: String(arrivalsToday),
      sub: "Guests checking in today",
      icon: ArrivalIcon,
      color: "text-teal-600",
      bg: "bg-teal-50",
    },
    {
      label: "Expected Departures",
      value: String(departuresToday),
      sub: "Guests checking out today",
      icon: DepartureIcon,
      color: "text-gold-600",
      bg: "bg-gold-50",
    },
    {
      label: "Outstanding Balance",
      value: formatDashboardCurrency(outstandingBalance),
      sub: "Total guest debt on folios",
      icon: Wallet,
      color: "text-danger",
      bg: "bg-danger-bg",
    },
  ];

  return (
    <div className="animate-slide-up">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-navy-500">Good day, {firstName}</h1>
        <p className="text-text-secondary mt-1">
          Here is a summary of the Axis Hotel activity for today.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="card group hover:shadow-card-hover hover:-translate-y-1 transition-all duration-300 border-border/60"
            >
              <div className="flex items-start justify-between mb-4">
                <div
                  className={`p-3 rounded-2xl ${kpi.bg} ${kpi.color} transition-transform duration-300 group-hover:scale-110`}
                >
                  <Icon size={24} strokeWidth={2} />
                </div>
                <div className="bg-bg rounded-full px-2 py-1 text-[10px] font-bold text-text-muted uppercase tracking-wider border border-border">
                  Daily
                </div>
              </div>
              <div>
                <p className="text-xs font-bold text-text-muted uppercase tracking-[0.1em]">
                  {kpi.label}
                </p>
                <p
                  className={`text-2xl font-bold tracking-tight tabular-nums mt-1 ${
                    kpi.color === "text-navy-500" ? "text-navy-500" : kpi.color
                  }`}
                >
                  {kpi.value}
                </p>
                <p className="text-xs text-text-secondary mt-1 font-medium italic opacity-80">
                  {kpi.sub}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {totalRooms === 0 && (
        <div className="card mt-8 bg-gold-50 border-gold-200">
          <p className="text-sm text-gold-900 font-medium">
            Welcome to your new system! No rooms have been added yet. Head to the
            <strong className="mx-1 underline text-gold-950 italic">Rooms</strong>
            page to set up your hotel inventory.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-8 items-start">
        <RevenueAnalyticsCard
          days={revenueAnalytics.days}
          sourceBreakdown={revenueAnalytics.sourceBreakdown}
          methodBreakdown={revenueAnalytics.methodBreakdown}
          totalCollected7d={revenueAnalytics.totalCollected7d}
          totalBilled7d={revenueAnalytics.totalBilled7d}
          canViewReports={canViewReports}
        />
        <LiveOccupancyCard rooms={occupancyRooms} />
      </div>
    </div>
  );
}
