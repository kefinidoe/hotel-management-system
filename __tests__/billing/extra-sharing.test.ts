import { describe, it, expect } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { accommodationRequired, folioTotals } from "@/lib/billing";
import {
  computeExtraSharingTotal,
  DEFAULT_EXTRA_SHARING_RATE,
  formatExtraSharingDescription,
  formatExtraSharingReversalDescription,
  parseAdditionalGuests,
  summariseExtraSharingCharges,
} from "@/lib/extra-sharing";
import { buildReportsWorkbook } from "@/lib/report-export";
import { hasRole, ROLE_GROUPS } from "@/lib/permissions";

type ReportExportData = Parameters<typeof buildReportsWorkbook>[0];

describe("Extra Sharing / Visitor Charges", () => {
  it("defaults to KES 500 per additional person and scales linearly", () => {
    expect(DEFAULT_EXTRA_SHARING_RATE).toBe(500);
    expect(computeExtraSharingTotal(1, DEFAULT_EXTRA_SHARING_RATE)).toBe(500);
    expect(computeExtraSharingTotal(2, DEFAULT_EXTRA_SHARING_RATE)).toBe(1000);
    expect(computeExtraSharingTotal(3, 750)).toBe(2250);
  });

  it("validates integer additional guests between 1 and 20", () => {
    expect(parseAdditionalGuests(1)).toBe(1);
    expect(parseAdditionalGuests("2")).toBe(2);
    expect(() => parseAdditionalGuests(0)).toThrow();
    expect(() => parseAdditionalGuests(-1)).toThrow();
    expect(() => parseAdditionalGuests(1.5)).toThrow();
    expect(() => parseAdditionalGuests("")).toThrow();
  });

  it("formats clear folio item and reversal descriptions linked to the room", () => {
    expect(formatExtraSharingDescription("105")).toBe(
      "Extra Sharing / Additional Guest — Room 105"
    );
    expect(formatExtraSharingReversalDescription("105")).toBe(
      "Reversal: Extra Sharing / Additional Guest — Room 105"
    );
  });

  it("updates folio totals immediately without changing room-rate accommodation pricing", () => {
    const roomAccom = accommodationRequired([4000], 2, 0);
    expect(roomAccom).toBe(8000);

    const extraOne = computeExtraSharingTotal(1, 500);
    const afterAdd = folioTotals([roomAccom, extraOne], [8000]);
    expect(afterAdd.required).toBe(8500);
    expect(afterAdd.paid).toBe(8000);
    expect(afterAdd.balance).toBe(500);

    // Reversal adds compensating negative folio item instead of deleting the original
    const afterReverse = folioTotals([roomAccom, extraOne, -extraOne], [8000]);
    expect(afterReverse.required).toBe(8000);
    expect(afterReverse.balance).toBe(0);
  });

  it("summarises active vs reversed extra sharing charges", () => {
    const summary = summariseExtraSharingCharges([
      { additionalGuests: 1, totalAmount: 500, status: "ACTIVE" },
      { additionalGuests: 2, totalAmount: 1000, status: "REVERSED" },
      { additionalGuests: 1, totalAmount: 500, status: "ACTIVE" },
    ]);
    expect(summary).toEqual({
      activeAdditionalGuests: 2,
      activeTotalAmount: 1000,
      activeCount: 2,
      reversedCount: 1,
    });
  });

  it("enforces staff permissions for adding/reversing vs hotel rate configuration", () => {
    expect(hasRole("RECEPTIONIST", ROLE_GROUPS.GUEST_STAYS)).toBe(true);
    expect(hasRole("MANAGER", ROLE_GROUPS.GUEST_STAYS)).toBe(true);
    expect(hasRole("ADMIN", ROLE_GROUPS.GUEST_STAYS)).toBe(true);
    expect(hasRole("WAITER", ROLE_GROUPS.GUEST_STAYS)).toBe(false);
    expect(hasRole("RECEPTIONIST", ROLE_GROUPS.MANAGEMENT)).toBe(false);
    expect(hasRole("MANAGER", ROLE_GROUPS.MANAGEMENT)).toBe(true);
  });

  it("includes Extra Sharing in Excel report exports", () => {
    const data: ReportExportData = {
      range: { startDate: "2026-11-01", endDate: "2026-11-30" },
      billed: [
        { type: "ROOM_CHARGE", total: 8000 },
        { type: "EXTRA_SHARING", total: 1000 },
      ],
      billedTotal: 9000,
      collected: [{ method: "Cash", total: 9000 }],
      collectedTotal: 9000,
      expensesBreakdown: [],
      expensesTotal: 0,
      netCashFlow: 9000,
      bookingSummary: {
        totalBookings: 1,
        statusCounts: { CHECKED_IN: 1 },
        bookedAccommodation: 8000,
        totalBilled: 9000,
        amountPaid: 9000,
        balanceDue: 0,
        creditBalance: 0,
      },
      bookingHistory: [
        {
          code: "RES-2026-001",
          guest: { fullName: "Test Guest", phone: null, email: null },
          checkInDate: "2026-11-10T00:00:00.000Z",
          checkOutDate: "2026-11-12T00:00:00.000Z",
          status: "CHECKED_IN",
          source: "WALK_IN",
          adults: 1,
          children: 0,
          rooms: [{ number: "105", roomType: "Single - Bed Only", nightlyRate: 4000 }],
          bookedAccommodation: 8000,
          accommodationSpent: 8000,
          restaurantSpent: 0,
          extraSharingSpent: 1000,
          otherSpent: 0,
          totalBilled: 9000,
          amountPaid: 9000,
          balance: 0,
        },
      ],
      restaurant: {
        summary: {
          revenue: 0,
          itemsSold: 0,
          saleLines: 0,
          payNowRevenue: 0,
          roomChargeRevenue: 0,
        },
        topItems: [],
        sales: [],
      },
      inventory: {
        summary: {
          activeItems: 0,
          lowStockItems: 0,
          outOfStockItems: 0,
          currentStockValue: 0,
          usageCost: 0,
          wastageCost: 0,
        },
        items: [],
      },
    };

    const zip = unzipSync(buildReportsWorkbook(data));
    const overviewXml = strFromU8(zip["xl/worksheets/sheet1.xml"]);
    const bookingXml = strFromU8(zip["xl/worksheets/sheet2.xml"]);
    expect(overviewXml).toContain("Extra Sharing");
    expect(bookingXml).toContain("Extra Sharing Spend");
    expect(bookingXml).toContain("<v>1000</v>");
  });
});
