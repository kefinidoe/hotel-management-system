"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { RoomStatus } from "@prisma/client";
import { ArrowRight, BedDouble, UserPlus } from "lucide-react";
import clsx from "clsx";
import {
  isBookableToday,
  ROOM_STATUS_HINTS,
  ROOM_STATUS_LABELS,
} from "@/lib/room-status";

import {
  formatFloorLabel,
  type LiveOccupancyRoom,
} from "@/lib/dashboard-analytics";

type FilterKey =
  | "all"
  | "ready"
  | "occupied"
  | "cleaning"
  | "reserved"
  | "blocked";

function tileClasses(status: RoomStatus): {
  card: string;
  dot: string;
  statusText: string;
} {
  switch (status) {
    case "AVAILABLE":
    case "READY":
      return {
        card: "border-teal-500/25 bg-teal-50/40 hover:border-teal-500/60 hover:bg-teal-50/80",
        dot: "bg-teal-600",
        statusText: "text-teal-700",
      };
    case "OCCUPIED":
      return {
        card: "border-gold-500/30 bg-gold-50/45 hover:border-gold-500/70 hover:bg-gold-50/80",
        dot: "bg-gold-600",
        statusText: "text-gold-800",
      };
    case "RESERVED":
      return {
        card: "border-info/25 bg-info-bg/45 hover:border-info/60 hover:bg-info-bg/75",
        dot: "bg-info",
        statusText: "text-info-text",
      };
    case "CLEANING":
    case "DIRTY":
      return {
        card: "border-warning/25 bg-warning-bg/45 hover:border-warning/60 hover:bg-warning-bg/75",
        dot: "bg-warning",
        statusText: "text-warning-text",
      };
    case "MAINTENANCE":
    case "OUT_OF_ORDER":
      return {
        card: "border-danger/25 bg-danger-bg/40 hover:border-danger/60 hover:bg-danger-bg/70",
        dot: "bg-danger",
        statusText: "text-danger-text",
      };
    default:
      return {
        card: "border-border bg-bg/50 hover:border-slate-300",
        dot: "bg-text-muted",
        statusText: "text-text-secondary",
      };
  }
}

function matchesFilter(status: RoomStatus, filter: FilterKey): boolean {
  switch (filter) {
    case "all":
      return true;
    case "ready":
      return isBookableToday(status);
    case "occupied":
      return status === "OCCUPIED";
    case "cleaning":
      return status === "DIRTY" || status === "CLEANING";
    case "reserved":
      return status === "RESERVED";
    case "blocked":
      return status === "MAINTENANCE" || status === "OUT_OF_ORDER";
  }
}

export default function LiveOccupancyCard({
  rooms,
}: {
  rooms: LiveOccupancyRoom[];
}) {
  const [filter, setFilter] = useState<FilterKey>("all");

  const counts = useMemo(() => {
    let ready = 0;
    let occupied = 0;
    let cleaning = 0;
    let reserved = 0;
    let blocked = 0;
    for (const room of rooms) {
      if (isBookableToday(room.status)) ready += 1;
      else if (room.status === "OCCUPIED") occupied += 1;
      else if (room.status === "DIRTY" || room.status === "CLEANING") cleaning += 1;
      else if (room.status === "RESERVED") reserved += 1;
      else if (room.status === "MAINTENANCE" || room.status === "OUT_OF_ORDER")
        blocked += 1;
    }
    return {
      all: rooms.length,
      ready,
      occupied,
      cleaning,
      reserved,
      blocked,
    };
  }, [rooms]);

  const filteredRooms = useMemo(
    () => rooms.filter((room) => matchesFilter(room.status, filter)),
    [rooms, filter]
  );

  const floors = useMemo(() => {
    const grouped = new Map<string, LiveOccupancyRoom[]>();
    for (const room of filteredRooms) {
      const label = formatFloorLabel(room.floor);
      const list = grouped.get(label) ?? [];
      list.push(room);
      grouped.set(label, list);
    }
    return Array.from(grouped.entries()).map(([floorLabel, floorRooms]) => ({
      floorLabel,
      rooms: floorRooms,
    }));
  }, [filteredRooms]);

  const filterTabs: { key: FilterKey; label: string; count: number; dot?: string }[] =
    [
      { key: "all", label: "All", count: counts.all },
      { key: "ready", label: "Ready", count: counts.ready, dot: "bg-teal-600" },
      { key: "occupied", label: "Occupied", count: counts.occupied, dot: "bg-gold-600" },
      { key: "cleaning", label: "Cleaning", count: counts.cleaning, dot: "bg-warning" },
      ...(counts.reserved > 0
        ? [
            {
              key: "reserved" as const,
              label: "Reserved",
              count: counts.reserved,
              dot: "bg-info",
            },
          ]
        : []),
      {
        key: "blocked",
        label: "Out of Service",
        count: counts.blocked,
        dot: "bg-danger",
      },
    ];

  return (
    <section className="card border-border/60 flex flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-navy-500">Live Occupancy</h2>
            <span className="text-[11px] font-medium text-text-muted tabular-nums">
              {counts.occupied} / {counts.all} occupied
            </span>
          </div>
          <p className="text-xs text-text-secondary mt-0.5 tabular-nums">
            {counts.ready} bookable right now · Click any room to inspect or update
          </p>
        </div>

        <Link
          href="/dashboard/rooms"
          className="inline-flex items-center gap-1 text-xs font-semibold text-teal-600 hover:text-teal-700 whitespace-nowrap shrink-0 px-2 py-1 rounded-control hover:bg-teal-50 transition-colors"
        >
          Manage Rooms
          <ArrowRight size={13} />
        </Link>
      </div>

      {rooms.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4 rounded-xl border border-dashed border-border bg-bg/40">
          <div className="w-10 h-10 rounded-xl bg-navy-50 text-navy-500 flex items-center justify-center mb-3">
            <BedDouble size={20} />
          </div>
          <p className="text-sm font-semibold text-navy-500">
            No rooms configured yet
          </p>
          <p className="text-xs text-text-secondary mt-1 max-w-xs">
            Add rooms and room types to see the live floor-by-floor status map here.
          </p>
          <Link href="/dashboard/rooms" className="btn-secondary text-xs py-2 px-3 mt-4">
            Go to Rooms
          </Link>
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div
            className="flex flex-wrap items-center gap-1.5 pb-4 mb-4 border-b border-border/70"
            role="tablist"
            aria-label="Filter rooms by status"
          >
            {filterTabs.map((tab) => {
              const active = filter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(tab.key)}
                  className={clsx(
                    "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-control text-xs font-semibold border transition-colors whitespace-nowrap",
                    active
                      ? "bg-navy-500 text-white border-navy-500 shadow-sm"
                      : "bg-bg/70 text-text-secondary border-border hover:border-slate-300 hover:text-navy-500"
                  )}
                >
                  {tab.dot && (
                    <span
                      className={clsx(
                        "w-1.5 h-1.5 rounded-full shrink-0",
                        active ? "bg-white" : tab.dot
                      )}
                    />
                  )}
                  <span>{tab.label}</span>
                  <span
                    className={clsx(
                      "tabular-nums text-[11px]",
                      active ? "text-white/80" : "text-text-muted"
                    )}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Floor-by-Floor Room Grid */}
          {floors.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4 rounded-xl border border-dashed border-border bg-bg/30">
              <p className="text-sm font-medium text-text-secondary">
                No rooms match this status right now.
              </p>
              <button
                type="button"
                onClick={() => setFilter("all")}
                className="btn-secondary text-xs py-1.5 px-3 mt-3"
              >
                Show All Rooms
              </button>
            </div>
          ) : (
            <div className="space-y-4 max-h-[380px] overflow-y-auto pr-1">
              {floors.map((group) => (
                <div key={group.floorLabel}>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-text-muted">
                      {group.floorLabel}
                    </h3>
                    <span className="text-[11px] text-text-muted tabular-nums">
                      {group.rooms.length}{" "}
                      {group.rooms.length === 1 ? "room" : "rooms"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5">
                    {group.rooms.map((room) => {
                      const style = tileClasses(room.status);
                      const statusLabel = ROOM_STATUS_LABELS[room.status];
                      const statusHint = ROOM_STATUS_HINTS[room.status];

                      return (
                        <Link
                          key={room.id}
                          href={`/dashboard/rooms?highlight=${room.id}`}
                          title={`Room ${room.number} (${room.roomTypeName}) — ${statusLabel}: ${statusHint}`}
                          className={clsx(
                            "group rounded-xl border p-2.5 transition-all duration-150 flex flex-col justify-between min-h-[76px]",
                            style.card
                          )}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-sm font-bold text-navy-500 tabular-nums">
                              {room.number}
                            </span>
                            <span
                              className={clsx(
                                "w-2 h-2 rounded-full shrink-0",
                                style.dot
                              )}
                              aria-hidden="true"
                            />
                          </div>

                          <div className="mt-1 space-y-0.5 min-w-0">
                            <p
                              className={clsx(
                                "text-[11px] font-bold leading-tight truncate",
                                style.statusText
                              )}
                            >
                              {statusLabel}
                            </p>
                            {room.guestName ? (
                              <div className="flex items-center justify-between gap-1">
                                <p className="text-[11px] font-medium text-text-primary truncate">
                                  {room.guestName}
                                </p>
                                {room.extraSharingGuests > 0 && (
                                  <span
                                    className="inline-flex items-center gap-0.5 text-[10px] font-bold text-teal-700 shrink-0 tabular-nums"
                                    title={`${room.extraSharingGuests} extra sharing guest(s)`}
                                  >
                                    <UserPlus size={10} />+{room.extraSharingGuests}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <p className="text-[11px] text-text-muted truncate">
                                {room.roomTypeName}
                              </p>
                            )}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
