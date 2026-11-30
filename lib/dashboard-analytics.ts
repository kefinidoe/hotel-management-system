import type { FolioItemType, RoomStatus } from "@prisma/client";
import { roundMoney } from "@/lib/billing";
import { HOTEL_TIMEZONE } from "@/lib/dates";
import { reportDateKey } from "@/lib/reporting";

export type DailyRevenuePoint = {
  dateKey: string;
  shortDay: string;
  dateLabel: string;
  collected: number;
  billed: number;
  paymentCount: number;
};

export type RevenueSourceRow = {
  type: FolioItemType;
  total: number;
};

export type PaymentMethodRow = {
  method: string;
  total: number;
  count: number;
};

export type LiveOccupancyRoom = {
  id: string;
  number: string;
  floor: string | null;
  status: RoomStatus;
  roomTypeName: string;
  guestName: string | null;
  reservationCode: string | null;
  extraSharingGuests: number;
};

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + deltaDays))
    .toISOString()
    .slice(0, 10);
}

export function formatDashboardCurrency(value: number): string {
  return `KSh ${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatFloorLabel(floor: string | null): string {
  const trimmed = floor?.trim();
  if (!trimmed) return "Ground Floor";
  if (/^floor\s+/i.test(trimmed) || /^ground/i.test(trimmed)) {
    return trimmed;
  }
  return `Floor ${trimmed}`;
}

export function floorSortValue(floor: string | null): number {
  if (!floor || !floor.trim()) return 0;
  const match = floor.match(/\d+/);
  return match ? Number(match[0]) : 999;
}

export function buildDashboardRevenueAnalytics(params: {
  startKey: string;
  payments: {
    amount: number | { toString(): string };
    createdAt: Date;
    paymentMethod: { name: string };
  }[];
  folioItems: {
    type: FolioItemType;
    total: number | { toString(): string };
    createdAt: Date;
  }[];
}) {
  const dayBuckets = new Map<string, DailyRevenuePoint>();
  const shortDayFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: HOTEL_TIMEZONE,
    weekday: "short",
  });
  const dateLabelFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: HOTEL_TIMEZONE,
    month: "short",
    day: "numeric",
  });

  for (let i = 0; i < 7; i += 1) {
    const key = shiftDateKey(params.startKey, i);
    const noon = new Date(`${key}T12:00:00+03:00`);
    dayBuckets.set(key, {
      dateKey: key,
      shortDay: shortDayFormatter.format(noon),
      dateLabel: dateLabelFormatter.format(noon),
      collected: 0,
      billed: 0,
      paymentCount: 0,
    });
  }

  const methodTotals = new Map<string, { total: number; count: number }>();
  let totalCollected7d = 0;

  for (const payment of params.payments) {
    const amount = Number(payment.amount);
    totalCollected7d += amount;
    const key = reportDateKey(payment.createdAt);
    const bucket = dayBuckets.get(key);
    if (bucket) {
      bucket.collected = roundMoney(bucket.collected + amount);
      bucket.paymentCount += 1;
    }
    const methodName = payment.paymentMethod.name;
    const existing = methodTotals.get(methodName) ?? { total: 0, count: 0 };
    existing.total = roundMoney(existing.total + amount);
    existing.count += 1;
    methodTotals.set(methodName, existing);
  }

  const sourceTotals = new Map<FolioItemType, number>();
  let totalBilled7d = 0;

  for (const item of params.folioItems) {
    const total = Number(item.total);
    totalBilled7d += total;
    const key = reportDateKey(item.createdAt);
    const bucket = dayBuckets.get(key);
    if (bucket) {
      bucket.billed = roundMoney(bucket.billed + total);
    }
    sourceTotals.set(
      item.type,
      roundMoney((sourceTotals.get(item.type) ?? 0) + total)
    );
  }

  const days = Array.from(dayBuckets.values());
  const sourceBreakdown: RevenueSourceRow[] = Array.from(sourceTotals.entries())
    .map(([type, total]) => ({ type, total }))
    .filter((row) => row.total !== 0)
    .sort((a, b) => b.total - a.total);
  const methodBreakdown: PaymentMethodRow[] = Array.from(methodTotals.entries())
    .map(([method, stats]) => ({
      method,
      total: stats.total,
      count: stats.count,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    days,
    sourceBreakdown,
    methodBreakdown,
    totalCollected7d: roundMoney(totalCollected7d),
    totalBilled7d: roundMoney(totalBilled7d),
  };
}

export function buildLiveOccupancyRooms(params: {
  rooms: {
    id: string;
    number: string;
    floor: string | null;
    status: RoomStatus;
    roomType: { name: string };
  }[];
  activeRoomStays: {
    roomId: string;
    reservation: {
      code: string;
      guest: { fullName: string };
    };
  }[];
  extraByRoom: Map<string, number>;
}): LiveOccupancyRoom[] {
  const stayByRoomId = new Map<
    string,
    { guestName: string; reservationCode: string }
  >();
  for (const stay of params.activeRoomStays) {
    if (!stayByRoomId.has(stay.roomId)) {
      stayByRoomId.set(stay.roomId, {
        guestName: stay.reservation.guest.fullName,
        reservationCode: stay.reservation.code,
      });
    }
  }

  return [...params.rooms]
    .sort((a, b) => {
      const floorDiff = floorSortValue(a.floor) - floorSortValue(b.floor);
      if (floorDiff !== 0) return floorDiff;
      return a.number.localeCompare(b.number, undefined, { numeric: true });
    })
    .map((room) => {
      const stay = stayByRoomId.get(room.id);
      return {
        id: room.id,
        number: room.number,
        floor: room.floor,
        status: room.status,
        roomTypeName: room.roomType.name,
        guestName: stay?.guestName ?? null,
        reservationCode: stay?.reservationCode ?? null,
        extraSharingGuests: params.extraByRoom.get(room.id) ?? 0,
      };
    });
}
