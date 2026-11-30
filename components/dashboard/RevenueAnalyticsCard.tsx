"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, BarChart3, CreditCard, TrendingUp } from "lucide-react";
import type { FolioItemType } from "@prisma/client";
import clsx from "clsx";

import {
  formatDashboardCurrency,
  type DailyRevenuePoint,
  type PaymentMethodRow,
  type RevenueSourceRow,
} from "@/lib/dashboard-analytics";

type RevenueAnalyticsProps = {
  days: DailyRevenuePoint[];
  sourceBreakdown: RevenueSourceRow[];
  methodBreakdown: PaymentMethodRow[];
  totalCollected7d: number;
  totalBilled7d: number;
  canViewReports: boolean;
};

const SOURCE_LABELS: Record<FolioItemType, string> = {
  ROOM_CHARGE: "Room Charges",
  EXTRA_SHARING: "Extra Sharing",
  RESTAURANT: "Restaurant & Bar",
  LAUNDRY: "Laundry",
  OTHER_SERVICE: "Other Services",
  TAX: "Taxes & Levies",
  DISCOUNT: "Discounts & Credits",
};

export default function RevenueAnalyticsCard({
  days,
  sourceBreakdown,
  methodBreakdown,
  totalCollected7d,
  totalBilled7d,
  canViewReports,
}: RevenueAnalyticsProps) {
  const [metric, setMetric] = useState<"collected" | "billed">("collected");
  const [breakdownTab, setBreakdownTab] = useState<"source" | "method">("source");
  const [selectedDayKey, setSelectedDayKey] = useState<string>(
    days[days.length - 1]?.dateKey ?? ""
  );

  const selectedDay = useMemo(
    () => days.find((d) => d.dateKey === selectedDayKey) ?? days[days.length - 1] ?? null,
    [days, selectedDayKey]
  );

  const maxChartValue = useMemo(() => {
    const max = days.reduce((highest, d) => {
      const value = metric === "collected" ? d.collected : d.billed;
      return value > highest ? value : highest;
    }, 0);
    return max > 0 ? max : 1;
  }, [days, metric]);

  const dailyAverage = useMemo(() => {
    const activeDays = days.length || 1;
    const total = metric === "collected" ? totalCollected7d : totalBilled7d;
    return total / activeDays;
  }, [days.length, metric, totalBilled7d, totalCollected7d]);

  const totalPaymentsCount = useMemo(
    () => days.reduce((sum, d) => sum + d.paymentCount, 0),
    [days]
  );

  const positiveSourceSum = useMemo(
    () =>
      sourceBreakdown.reduce(
        (sum, row) => (row.total > 0 ? sum + row.total : sum),
        0
      ),
    [sourceBreakdown]
  );

  const hasAnyActivity = totalCollected7d > 0 || totalBilled7d !== 0;

  return (
    <section className="card border-border/60 flex flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-navy-500">Revenue Analytics</h2>
            <span className="text-[11px] font-medium text-text-muted">
              Last 7 days (EAT)
            </span>
          </div>
          <p className="text-xs text-text-secondary mt-0.5">
            Daily collections, folio charges, and payment channels
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className="inline-flex rounded-control border border-border bg-bg p-0.5 text-xs font-semibold"
            role="tablist"
            aria-label="Chart metric"
          >
            <button
              type="button"
              role="tab"
              aria-selected={metric === "collected"}
              onClick={() => setMetric("collected")}
              className={clsx(
                "px-2.5 py-1 rounded-[8px] transition-colors whitespace-nowrap",
                metric === "collected"
                  ? "bg-surface text-navy-500 shadow-sm"
                  : "text-text-secondary hover:text-navy-500"
              )}
            >
              Collected
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={metric === "billed"}
              onClick={() => setMetric("billed")}
              className={clsx(
                "px-2.5 py-1 rounded-[8px] transition-colors whitespace-nowrap",
                metric === "billed"
                  ? "bg-surface text-navy-500 shadow-sm"
                  : "text-text-secondary hover:text-navy-500"
              )}
            >
              Billed
            </button>
          </div>

          {canViewReports && (
            <Link
              href="/dashboard/reports"
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-600 hover:text-teal-700 whitespace-nowrap shrink-0 px-2 py-1 rounded-control hover:bg-teal-50 transition-colors"
            >
              Full Reports
              <ArrowRight size={13} />
            </Link>
          )}
        </div>
      </div>

      {/* 7-day Summary Row */}
      <div className="grid grid-cols-3 gap-3 pb-4 mb-4 border-b border-border/70">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
            7-Day Collected
          </p>
          <p className="text-sm sm:text-base font-bold text-navy-500 tabular-nums mt-0.5">
            {formatDashboardCurrency(totalCollected7d)}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
            7-Day Billed
          </p>
          <p className="text-sm sm:text-base font-bold text-text-primary tabular-nums mt-0.5">
            {formatDashboardCurrency(totalBilled7d)}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
            Daily Average
          </p>
          <p className="text-sm sm:text-base font-bold text-teal-600 tabular-nums mt-0.5">
            {formatDashboardCurrency(dailyAverage)}
          </p>
        </div>
      </div>

      {!hasAnyActivity ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4 rounded-xl border border-dashed border-border bg-bg/40">
          <div className="w-10 h-10 rounded-xl bg-navy-50 text-navy-500 flex items-center justify-center mb-3">
            <TrendingUp size={20} />
          </div>
          <p className="text-sm font-semibold text-navy-500">
            No financial activity in the last 7 days
          </p>
          <p className="text-xs text-text-secondary mt-1 max-w-xs">
            Completed payments and guest folio charges will appear here automatically as check-ins and restaurant orders are recorded.
          </p>
          <div className="mt-4 flex items-center gap-2">
            <Link href="/dashboard/front-desk" className="btn-secondary text-xs py-2 px-3">
              Open Front Desk
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Selected Day Readout */}
          {selectedDay && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-bg/70 border border-border/70 px-3 py-2 mb-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-navy-500">
                  {selectedDay.shortDay}, {selectedDay.dateLabel}
                </span>
                {selectedDay.dateKey === days[days.length - 1]?.dateKey && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded">
                    Today
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-4 tabular-nums">
                <span className="text-text-secondary">
                  Collected:{" "}
                  <strong className="text-navy-500">
                    {formatDashboardCurrency(selectedDay.collected)}
                  </strong>
                </span>
                <span className="text-text-secondary">
                  Billed:{" "}
                  <strong className="text-text-primary">
                    {formatDashboardCurrency(selectedDay.billed)}
                  </strong>
                </span>
                <span className="text-text-muted">
                  {selectedDay.paymentCount}{" "}
                  {selectedDay.paymentCount === 1 ? "payment" : "payments"}
                </span>
              </div>
            </div>
          )}

          {/* 7-Day Column Chart */}
          <div className="grid grid-cols-7 gap-2 items-end h-36 pt-3 pb-1 border-b border-border/70">
            {days.map((day, idx) => {
              const value = metric === "collected" ? day.collected : day.billed;
              const ratio = Math.max(0, value) / maxChartValue;
              const heightPct = value > 0 ? Math.max(8, Math.round(ratio * 100)) : 4;
              const isSelected = selectedDay?.dateKey === day.dateKey;
              const isToday = idx === days.length - 1;

              return (
                <button
                  key={day.dateKey}
                  type="button"
                  onClick={() => setSelectedDayKey(day.dateKey)}
                  onMouseEnter={() => setSelectedDayKey(day.dateKey)}
                  aria-label={`${day.shortDay} ${day.dateLabel}: ${formatDashboardCurrency(value)}`}
                  className={clsx(
                    "group flex flex-col items-center justify-end h-full rounded-lg px-1 py-1 transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500/30",
                    isSelected ? "bg-bg" : "hover:bg-bg/60"
                  )}
                >
                  <div className="w-full flex-1 flex items-end justify-center pb-1.5">
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={clsx(
                        "w-full max-w-[32px] rounded-t-md transition-all duration-300",
                        value <= 0
                          ? "bg-border/70"
                          : isToday
                          ? "bg-teal-500 group-hover:bg-teal-600"
                          : isSelected
                          ? "bg-navy-500"
                          : "bg-navy-500/75 group-hover:bg-navy-500"
                      )}
                    />
                  </div>
                  <span
                    className={clsx(
                      "text-[11px] font-semibold leading-tight",
                      isSelected ? "text-navy-500" : "text-text-secondary"
                    )}
                  >
                    {day.shortDay}
                  </span>
                  <span className="text-[10px] text-text-muted tabular-nums leading-tight">
                    {day.dateLabel.split(" ")[1] ?? day.dateLabel}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Breakdown Tabs: By Source vs Payment Methods */}
          <div className="mt-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-3 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setBreakdownTab("source")}
                  className={clsx(
                    "inline-flex items-center gap-1.5 pb-1 border-b-2 transition-colors",
                    breakdownTab === "source"
                      ? "border-teal-500 text-navy-500"
                      : "border-transparent text-text-muted hover:text-text-primary"
                  )}
                >
                  <BarChart3 size={13} />
                  Charges by Source
                </button>
                <button
                  type="button"
                  onClick={() => setBreakdownTab("method")}
                  className={clsx(
                    "inline-flex items-center gap-1.5 pb-1 border-b-2 transition-colors",
                    breakdownTab === "method"
                      ? "border-teal-500 text-navy-500"
                      : "border-transparent text-text-muted hover:text-text-primary"
                  )}
                >
                  <CreditCard size={13} />
                  Payment Methods ({totalPaymentsCount})
                </button>
              </div>
            </div>

            {breakdownTab === "source" ? (
              sourceBreakdown.length === 0 ? (
                <p className="text-xs text-text-muted py-3">
                  No folio charges posted in the last 7 days.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {sourceBreakdown.map((item) => {
                    const share =
                      positiveSourceSum > 0 && item.total > 0
                        ? Math.round((item.total / positiveSourceSum) * 100)
                        : 0;
                    const barWidth =
                      positiveSourceSum > 0 && item.total > 0
                        ? Math.max(4, Math.min(100, (item.total / positiveSourceSum) * 100))
                        : 0;
                    const isDiscount = item.type === "DISCOUNT" || item.total < 0;

                    return (
                      <div key={item.type} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-medium text-text-primary truncate">
                            {SOURCE_LABELS[item.type] ?? item.type}
                          </span>
                          <span className="tabular-nums font-semibold text-navy-500 shrink-0">
                            {formatDashboardCurrency(item.total)}
                            {!isDiscount && positiveSourceSum > 0 && (
                              <span className="ml-1.5 text-[11px] font-normal text-text-muted">
                                ({share}%)
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-bg overflow-hidden">
                          <div
                            style={{ width: `${barWidth}%` }}
                            className={clsx(
                              "h-full rounded-full transition-all duration-300",
                              isDiscount ? "bg-gold-500" : "bg-teal-500"
                            )}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : methodBreakdown.length === 0 ? (
              <p className="text-xs text-text-muted py-3">
                No completed payments received in the last 7 days.
              </p>
            ) : (
              <div className="space-y-2.5">
                {methodBreakdown.map((pm) => {
                  const share =
                    totalCollected7d > 0
                      ? Math.round((pm.total / totalCollected7d) * 100)
                      : 0;
                  const barWidth =
                    totalCollected7d > 0
                      ? Math.max(4, Math.min(100, (pm.total / totalCollected7d) * 100))
                      : 0;
                  return (
                    <div key={pm.method} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-medium text-text-primary truncate">
                          {pm.method}
                          <span className="ml-1.5 text-[11px] text-text-muted font-normal tabular-nums">
                            ({pm.count} {pm.count === 1 ? "tx" : "txs"})
                          </span>
                        </span>
                        <span className="tabular-nums font-semibold text-navy-500 shrink-0">
                          {formatDashboardCurrency(pm.total)}
                          <span className="ml-1.5 text-[11px] font-normal text-text-muted">
                            ({share}%)
                          </span>
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-bg overflow-hidden">
                        <div
                          style={{ width: `${barWidth}%` }}
                          className="h-full rounded-full bg-navy-500 transition-all duration-300"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
