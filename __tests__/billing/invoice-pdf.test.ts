import fs from "node:fs";
import path from "node:path";
import { PDFDocument, PDFName } from "pdf-lib";
import { describe, it, expect } from "vitest";
import { buildCheckoutInvoicePdf, type InvoiceFolioData } from "@/lib/invoice-pdf";

function sampleFolio(itemCount = 3): InvoiceFolioData {
  const items = Array.from({ length: itemCount }, (_, i) => ({
    id: `item-${i + 1}`,
    type: i === 0 ? "ROOM_CHARGE" : i === 1 ? "EXTRA_SHARING" : "RESTAURANT",
    description:
      i === 0
        ? "Room 104 - Deluxe Double (2 nights)"
        : i === 1
        ? "Extra Sharing / Additional Guest - Room 104"
        : `Restaurant Order #${100 + i} - Grilled Tilapia & Ugali`,
    quantity: i === 0 ? 2 : 1,
    unitPrice: i === 0 ? 6500 : i === 1 ? 500 : 1497.9,
    total: i === 0 ? 13000 : i === 1 ? 500 : 1497.9,
    createdAt: "2026-11-30T10:15:00.000Z",
    staffName: i === 0 ? "Receptionist Jane" : "Cashier Brian",
  }));

  const required = items.reduce((sum, item) => sum + item.total, 0);

  return {
    id: "folio-test-001",
    guestName: "Amina Wanjiku",
    guestPhone: "+254 712 345 678",
    guestEmail: "amina@example.com",
    guestIdNumber: "31245678",
    guestNationality: "Kenyan",
    isClosed: true,
    reservation: {
      id: "res-001",
      code: "RES-2026-0042",
      status: "CHECKED_OUT",
      checkInDate: "2026-11-28T00:00:00.000Z",
      checkOutDate: "2026-11-30T00:00:00.000Z",
      adults: 2,
      children: 0,
      rooms: [
        {
          id: "room-104",
          number: "104",
          roomTypeName: "Deluxe Double",
          rate: 6500,
        },
      ],
    },
    items,
    payments: [
      {
        id: "pay-1",
        amount: required,
        method: "M-Pesa",
        reference: "UJK8921KL",
        cashierName: "Receptionist Jane",
        createdAt: "2026-11-30T09:45:00.000Z",
      },
    ],
    extraSharingRate: 500,
    extraSharingSummary: {
      activeAdditionalGuests: 1,
      activeTotalAmount: 500,
      activeCount: 1,
      reversedCount: 0,
    },
    required,
    paid: required,
    balance: 0,
  };
}

describe("checkout invoice PDF generator", () => {
  it("embeds the Axis Hotel Nakuru logo, metadata, and excludes website URLs", async () => {
    const logoBytes = fs.readFileSync(
      path.join(process.cwd(), "public", "axis-hotel-mark.png")
    );
    const pdfBytes = await buildCheckoutInvoicePdf(sampleFolio(3), logoBytes);

    const header = Buffer.from(pdfBytes.slice(0, 8)).toString("ascii");
    expect(header.startsWith("%PDF-")).toBe(true);
    expect(pdfBytes.byteLength).toBeGreaterThan(8000);

    const parsed = await PDFDocument.load(pdfBytes);
    expect(parsed.getPageCount()).toBe(1);
    expect(parsed.getTitle()).toBe("Axis Hotel Nakuru - Checkout Invoice INV-RES-2026-0042");
    expect(parsed.getAuthor()).toBe("Axis Hotel Nakuru");

    // Verify the embedded logo image XObject is attached to page 1 resources
    const xObject = parsed.getPage(0).node.Resources()?.lookup(PDFName.of("XObject"));
    expect(xObject).toBeDefined();

    const rawLatin1 = Buffer.from(pdfBytes).toString("latin1");
    expect(rawLatin1).not.toContain("vercel.app");
    expect(rawLatin1).not.toContain("http://");
    expect(rawLatin1).not.toContain("https://");
  });

  it("paginates cleanly when a folio has many itemized charges", async () => {
    const logoBytes = fs.readFileSync(
      path.join(process.cwd(), "public", "axis-hotel-mark.png")
    );
    const pdfBytes = await buildCheckoutInvoicePdf(sampleFolio(35), logoBytes);
    const parsed = await PDFDocument.load(pdfBytes);

    expect(parsed.getPageCount()).toBeGreaterThan(1);
  });
});
