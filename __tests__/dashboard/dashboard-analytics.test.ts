import { describe, it, expect } from "vitest";
import {
  buildDashboardRevenueAnalytics,
  buildLiveOccupancyRooms,
  formatDashboardCurrency,
  formatFloorLabel,
  shiftDateKey,
} from "@/lib/dashboard-analytics";

describe("dashboard-analytics helpers", () => {
  it("formats KSh currency consistently with 2 decimal places", () => {
    expect(formatDashboardCurrency(15997.9)).toBe("KSh 15,997.90");
    expect(formatDashboardCurrency(0)).toBe("KSh 0.00");
    expect(formatDashboardCurrency(500)).toBe("KSh 500.00");
  });

  it("shifts Nairobi date keys accurately across month boundaries", () => {
    expect(shiftDateKey("2026-12-02", -6)).toBe("2026-11-26");
    expect(shiftDateKey("2026-11-24", 6)).toBe("2026-11-30");
  });

  it("buckets 7-day payments and folio items by Africa/Nairobi business day", () => {
    // 2026-11-29T22:30:00Z is 2026-11-30 01:30 EAT (Africa/Nairobi)
    const nightShiftPayment = new Date("2026-11-29T22:30:00.000Z");
    const dayPayment = new Date("2026-11-29T10:00:00.000Z");

    const analytics = buildDashboardRevenueAnalytics({
      startKey: "2026-11-24",
      payments: [
        {
          amount: 12000,
          createdAt: dayPayment,
          paymentMethod: { name: "M-Pesa" },
        },
        {
          amount: 3997.9,
          createdAt: nightShiftPayment,
          paymentMethod: { name: "Cash" },
        },
      ],
      folioItems: [
        {
          type: "ROOM_CHARGE",
          total: 14000,
          createdAt: dayPayment,
        },
        {
          type: "EXTRA_SHARING",
          total: 500,
          createdAt: nightShiftPayment,
        },
        {
          type: "RESTAURANT",
          total: 1497.9,
          createdAt: nightShiftPayment,
        },
      ],
    });

    expect(analytics.days).toHaveLength(7);
    expect(analytics.totalCollected7d).toBe(15997.9);
    expect(analytics.totalBilled7d).toBe(15997.9);

    const nov29 = analytics.days.find((d) => d.dateKey === "2026-11-29");
    const nov30 = analytics.days.find((d) => d.dateKey === "2026-11-30");

    expect(nov29?.collected).toBe(12000);
    expect(nov29?.billed).toBe(14000);
    expect(nov30?.collected).toBe(3997.9);
    expect(nov30?.billed).toBe(1997.9);
    expect(nov30?.paymentCount).toBe(1);

    expect(analytics.methodBreakdown[0]).toEqual({
      method: "M-Pesa",
      total: 12000,
      count: 1,
    });
    expect(analytics.sourceBreakdown.map((s) => s.type)).toEqual([
      "ROOM_CHARGE",
      "RESTAURANT",
      "EXTRA_SHARING",
    ]);
  });

  it("formats floor labels cleanly and sorts rooms with guest & extra-sharing info", () => {
    expect(formatFloorLabel(null)).toBe("Ground Floor");
    expect(formatFloorLabel("1")).toBe("Floor 1");
    expect(formatFloorLabel("Floor 2")).toBe("Floor 2");

    const extraByRoom = new Map<string, number>([["r-102", 2]]);
    const result = buildLiveOccupancyRooms({
      rooms: [
        {
          id: "r-201",
          number: "201",
          floor: "2",
          status: "DIRTY",
          roomType: { name: "Suite" },
        },
        {
          id: "r-102",
          number: "102",
          floor: "1",
          status: "OCCUPIED",
          roomType: { name: "Deluxe" },
        },
        {
          id: "r-101",
          number: "101",
          floor: "1",
          status: "AVAILABLE",
          roomType: { name: "Standard" },
        },
      ],
      activeRoomStays: [
        {
          roomId: "r-102",
          reservation: {
            code: "RES-102",
            guest: { fullName: "Amina Wanjiku" },
          },
        },
      ],
      extraByRoom,
    });

    expect(result.map((r) => r.number)).toEqual(["101", "102", "201"]);
    expect(result[1].guestName).toBe("Amina Wanjiku");
    expect(result[1].extraSharingGuests).toBe(2);
    expect(result[0].guestName).toBeNull();
  });
});
