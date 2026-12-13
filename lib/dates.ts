export function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay(); // 0 = Sun ... 6 = Sat
  const diff = (day === 0 ? -6 : 1) - day; // shift back to Monday
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** True if [aStart, aEnd) overlaps [bStart, bEnd) — used to prevent double-booking. */
export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * The hotel's timezone. Every date shown to staff is a *business* date in
 * Nakuru, not whatever zone the process or the device happens to be in.
 *
 * Why this is pinned rather than left to the runtime: a restaurant charge or an
 * expense posted at 01:00 EAT is stored as 22:00 UTC the previous day, so a
 * bare `toLocaleDateString()` on a UTC machine (a server, or a device set to
 * UTC) files it under the wrong day. That is exactly the slip a night-shift
 * entry would produce.
 */
export const HOTEL_TIMEZONE = "Africa/Nairobi";
const HOTEL_OFFSET = "+03:00";

/** Returns the current calendar date (YYYY-MM-DD) in Africa/Nairobi. */
export function hotelTodayIso(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: HOTEL_TIMEZONE });
}

/** Returns midnight (00:00:00 EAT) at the start of the hotel's current day. */
export function hotelStartOfDay(now: Date = new Date()): Date {
  return new Date(`${hotelTodayIso(now)}T00:00:00${HOTEL_OFFSET}`);
}

/** Returns midnight (00:00:00 EAT) at the start of the hotel's next day. */
export function hotelEndOfDay(now: Date = new Date()): Date {
  const start = hotelStartOfDay(now);
  return new Date(start.getTime() + 86_400_000);
}

/** Returns midnight (00:00:00 EAT) on the 1st of the current month in Nakuru. */
export function hotelStartOfMonth(now: Date = new Date()): Date {
  const ym = hotelTodayIso(now).slice(0, 7);
  return new Date(`${ym}-01T00:00:00${HOTEL_OFFSET}`);
}

/** Returns the current hour (0-23) in Africa/Nairobi. */
export function hotelHour(now: Date = new Date()): number {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: HOTEL_TIMEZONE,
    hour: "2-digit",
    hour12: false,
  }).format(now);
  const parsed = Number(hourStr);
  return parsed === 24 ? 0 : parsed;
}

/**
 * Returns 7 UTC-midnight Dates (Mon..Sun) for the Nakuru calendar week at `weekOffset`.
 * Using UTC-midnight calendar dates keeps `isoDay(d)` exact and eliminates SSR/client
 * timezone drift around midnight-03:00 EAT.
 */
export function hotelWeekDates(weekOffset = 0, now: Date = new Date()): Date[] {
  const todayIso = hotelTodayIso(now);
  const [y, m, d] = todayIso.split("-").map(Number);
  const todayUtc = new Date(Date.UTC(y, m - 1, d));
  const day = todayUtc.getUTCDay(); // 0 = Sun ... 6 = Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const mondayUtc = new Date(todayUtc.getTime() + (diffToMonday + weekOffset * 7) * 86_400_000);
  return Array.from({ length: 7 }, (_, i) => new Date(mondayUtc.getTime() + i * 86_400_000));
}

/**
 * Formats a date/time for display, pinned to the hotel's timezone.
 *
 * `locale` is deliberately left undefined by default so the rendered format is
 * whatever the browser already produced -- this fixes the *day*, not the look.
 * Pass a locale to get a stable format (used by the tests).
 */
export function formatDisplayDate(value: Date | string, locale?: string): string {
  return new Date(value).toLocaleDateString(locale, { timeZone: HOTEL_TIMEZONE });
}

/** Formats time in Africa/Nairobi (HH:MM AM/PM) consistently on SSR and browser. */
export function formatHotelTime(value: Date | string): string {
  return new Date(value).toLocaleTimeString("en-KE", {
    timeZone: HOTEL_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Formats short date + time in Africa/Nairobi consistently on SSR and browser. */
export function formatHotelDateTime(value: Date | string): string {
  return new Date(value).toLocaleString("en-KE", {
    timeZone: HOTEL_TIMEZONE,
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** The standard hotel checkout time (24h format). */
export const STANDARD_CHECKOUT_TIME = "10:00";

/** Returns the checkout deadline (10:00 AM EAT) for a given reservation checkOutDate. */
export function getCheckoutDeadline(date: Date | string): Date {
  const day = isoDay(new Date(date));
  return new Date(`${day}T${STANDARD_CHECKOUT_TIME}:00${HOTEL_OFFSET}`);
}

/** True if the guest is past the checkout deadline by the given grace period in minutes. */
export function isOverdue(checkOutDate: Date | string, graceMinutes = 30, now: Date = new Date()): boolean {
  const deadline = getCheckoutDeadline(checkOutDate);
  const overdueTime = new Date(deadline.getTime() + graceMinutes * 60 * 1000);
  return now > overdueTime;
}
