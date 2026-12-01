import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { stayNights } from "@/lib/billing";
import { HOTEL_TIMEZONE } from "@/lib/dates";

export type InvoiceFolioData = {
  id: string;
  guestName: string;
  guestPhone: string | null;
  guestEmail?: string | null;
  guestIdNumber?: string | null;
  guestNationality?: string | null;
  isClosed: boolean;
  reservation: {
    id: string;
    code: string;
    status: string;
    checkInDate: string;
    checkOutDate: string;
    adults?: number;
    children?: number;
    rooms: {
      id: string;
      number: string;
      roomTypeName?: string;
      rate: number;
    }[];
  } | null;
  items: {
    id: string;
    type: string;
    description: string;
    quantity: number;
    unitPrice: number;
    total: number;
    createdAt: string;
    staffName: string | null;
  }[];
  payments: {
    id: string;
    amount: number;
    method: string;
    reference: string | null;
    cashierName: string | null;
    createdAt: string;
  }[];
  extraSharingRate: number;
  extraSharingSummary: {
    activeAdditionalGuests: number;
    activeTotalAmount: number;
    activeCount: number;
    reversedCount: number;
  };
  required: number;
  paid: number;
  balance: number;
};

const ITEM_TYPE_LABELS: Record<string, string> = {
  ROOM_CHARGE: "Room",
  EXTRA_SHARING: "Extra Sharing",
  RESTAURANT: "Restaurant",
  LAUNDRY: "Laundry",
  OTHER_SERVICE: "Service",
  TAX: "Tax",
  DISCOUNT: "Discount",
};

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 36;
const CONTENT_W = PAGE_W - MARGIN * 2; // 523.28

function safeText(value: string): string {
  return value
    .replaceAll("\u2014", "-")
    .replaceAll("\u2013", "-")
    .replaceAll("\u2018", "'")
    .replaceAll("\u2019", "'")
    .replaceAll("\u201C", '"')
    .replaceAll("\u201D", '"')
    .replaceAll("\u00A0", " ")
    .replace(/[^\x20-\x7E]/g, "?");
}

function formatMoney(value: number): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return value < 0 ? `-KSh ${formatted}` : `KSh ${formatted}`;
}

function formatDateEat(isoOrDate: string | Date): string {
  return safeText(
    new Intl.DateTimeFormat("en-US", {
      timeZone: HOTEL_TIMEZONE,
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(isoOrDate))
  );
}

function formatDateTimeEat(isoOrDate: string | Date): string {
  return safeText(
    new Intl.DateTimeFormat("en-US", {
      timeZone: HOTEL_TIMEZONE,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(isoOrDate))
  );
}

function fitLines(text: string, font: PDFFont, size: number, maxWidth: number, maxLines = 2): string[] {
  const clean = safeText(text).trim() || "-";
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        // Hard-trim single long token
        let trimmed = word;
        while (trimmed.length > 1 && font.widthOfTextAtSize(`${trimmed}...`, size) > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        lines.push(`${trimmed}...`);
        current = "";
      }
      if (lines.length === maxLines) break;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && font.widthOfTextAtSize(`${last}...`, size) > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last}...`;
  }

  return lines.length > 0 ? lines : ["-"];
}

function drawRightText(
  page: PDFPage,
  text: string,
  rightX: number,
  y: number,
  size: number,
  font: PDFFont,
  color: ReturnType<typeof rgb>
) {
  const clean = safeText(text);
  const w = font.widthOfTextAtSize(clean, size);
  page.drawText(clean, { x: rightX - w, y, size, font, color });
}

export async function buildCheckoutInvoicePdf(
  folio: InvoiceFolioData,
  logoPngBytes?: Uint8Array | ArrayBuffer | null
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(0.043, 0.008, 0.267); // #0B0244
  const gold = rgb(0.859, 0.573, 0.122); // #DB921F
  const goldSoft = rgb(0.906, 0.741, 0.365); // #E7BD5D
  const teal = rgb(0.11, 0.596, 0.62); // #1C989E
  const ivory = rgb(0.98, 0.976, 0.965); // #FAF9F6
  const border = rgb(0.918, 0.914, 0.894); // #EAE9E4
  const ink = rgb(0.102, 0.114, 0.102); // #1A1D1A
  const muted = rgb(0.369, 0.388, 0.369); // #5E635E
  const silver = rgb(0.843, 0.851, 0.91);
  const success = rgb(0.082, 0.502, 0.239); // #15803D
  const successBg = rgb(0.863, 0.988, 0.906);
  const danger = rgb(0.725, 0.11, 0.11); // #B91C1C
  const warning = rgb(0.706, 0.325, 0.035); // #B45309
  const warningBg = rgb(0.996, 0.953, 0.78);
  const white = rgb(1, 1, 1);

  let logoImage: PDFImage | null = null;
  if (logoPngBytes && (logoPngBytes instanceof Uint8Array ? logoPngBytes.byteLength > 0 : logoPngBytes.byteLength > 0)) {
    try {
      logoImage = await doc.embedPng(logoPngBytes);
    } catch {
      logoImage = null;
    }
  }

  const invoiceRef = `INV-${folio.reservation?.code ?? folio.id.slice(-8).toUpperCase()}`;
  const issuedAt = formatDateTimeEat(new Date());
  const statusText = folio.isClosed
    ? "CLOSED / CHECKED OUT"
    : folio.balance <= 0
    ? "SETTLED"
    : "BALANCE DUE";
  const statusTextColor = folio.balance <= 0 ? success : warning;
  const statusPillBg = folio.balance <= 0 ? successBg : warningBg;

  const pages: PDFPage[] = [];

  function drawFirstPageMasthead(page: PDFPage): number {
    // Navy header banner
    page.drawRectangle({ x: 0, y: PAGE_H - 98, width: PAGE_W, height: 98, color: navy });
    page.drawRectangle({ x: 0, y: PAGE_H - 102, width: PAGE_W, height: 4, color: gold });

    const textLeft = logoImage ? MARGIN + 72 : MARGIN;
    if (logoImage) {
      const dims = logoImage.scaleToFit(58, 60);
      page.drawImage(logoImage, {
        x: MARGIN,
        y: PAGE_H - 78 + (60 - dims.height) / 2,
        width: dims.width,
        height: dims.height,
      });
    }

    page.drawText("AXIS HOTEL NAKURU", {
      x: textLeft,
      y: PAGE_H - 39,
      size: 17,
      font: bold,
      color: white,
    });
    page.drawText("Hospitality & Fine Dining  |  Nakuru, Kenya", {
      x: textLeft,
      y: PAGE_H - 55,
      size: 9,
      font: regular,
      color: goldSoft,
    });
    page.drawText("Guest Folio & Checkout Invoice", {
      x: textLeft,
      y: PAGE_H - 72,
      size: 10,
      font: regular,
      color: silver,
    });

    const rightEdge = PAGE_W - MARGIN;
    drawRightText(page, "OFFICIAL CHECKOUT INVOICE", rightEdge, PAGE_H - 32, 7.5, bold, goldSoft);
    drawRightText(page, invoiceRef, rightEdge, PAGE_H - 49, 11.5, bold, white);
    drawRightText(page, `Issued: ${issuedAt}`, rightEdge, PAGE_H - 64, 8, regular, silver);

    const badgeW = bold.widthOfTextAtSize(statusText, 7.5) + 14;
    const badgeX = rightEdge - badgeW;
    const badgeY = PAGE_H - 86;
    page.drawRectangle({ x: badgeX, y: badgeY, width: badgeW, height: 15, color: statusPillBg });
    page.drawText(statusText, {
      x: badgeX + 7,
      y: badgeY + 4.5,
      size: 7.5,
      font: bold,
      color: statusTextColor,
    });

    return PAGE_H - 118;
  }

  function addContinuationPage(): { page: PDFPage; y: number } {
    const page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    page.drawRectangle({ x: 0, y: PAGE_H - 46, width: PAGE_W, height: 46, color: navy });
    page.drawRectangle({ x: 0, y: PAGE_H - 49, width: PAGE_W, height: 3, color: gold });

    if (logoImage) {
      const dims = logoImage.scaleToFit(28, 28);
      page.drawImage(logoImage, {
        x: MARGIN,
        y: PAGE_H - 37 + (28 - dims.height) / 2,
        width: dims.width,
        height: dims.height,
      });
    }

    page.drawText("AXIS HOTEL NAKURU", {
      x: logoImage ? MARGIN + 36 : MARGIN,
      y: PAGE_H - 27,
      size: 11,
      font: bold,
      color: white,
    });
    drawRightText(
      page,
      `${invoiceRef}  |  ${folio.guestName}`,
      PAGE_W - MARGIN,
      PAGE_H - 27,
      9,
      regular,
      silver
    );
    return { page, y: PAGE_H - 72 };
  }

  // Page 1
  let page = doc.addPage([PAGE_W, PAGE_H]);
  pages.push(page);
  let y = drawFirstPageMasthead(page);

  // Guest & Stay Details Panel
  const infoHeight = 96;
  const infoBottom = y - infoHeight;
  page.drawRectangle({
    x: MARGIN,
    y: infoBottom,
    width: CONTENT_W,
    height: infoHeight,
    color: ivory,
    borderColor: border,
    borderWidth: 0.75,
  });
  const midX = MARGIN + CONTENT_W / 2;
  page.drawLine({
    start: { x: midX, y: infoBottom + 10 },
    end: { x: midX, y: y - 10 },
    thickness: 0.75,
    color: border,
  });

  // Left: Guest Details
  let leftY = y - 18;
  page.drawText("BILL TO  /  GUEST DETAILS", {
    x: MARGIN + 14,
    y: leftY,
    size: 7.5,
    font: bold,
    color: muted,
  });
  leftY -= 16;
  const guestNameLines = fitLines(folio.guestName, bold, 11.5, CONTENT_W / 2 - 28, 1);
  page.drawText(guestNameLines[0], {
    x: MARGIN + 14,
    y: leftY,
    size: 11.5,
    font: bold,
    color: navy,
  });
  leftY -= 15;

  const guestContactParts: string[] = [];
  if (folio.guestPhone) guestContactParts.push(`Tel: ${folio.guestPhone}`);
  if (folio.guestEmail) guestContactParts.push(folio.guestEmail);
  if (guestContactParts.length > 0) {
    const contactLine = fitLines(guestContactParts.join("  |  "), regular, 8.5, CONTENT_W / 2 - 28, 1)[0];
    page.drawText(contactLine, { x: MARGIN + 14, y: leftY, size: 8.5, font: regular, color: ink });
    leftY -= 13;
  }

  const idParts: string[] = [];
  if (folio.guestNationality) idParts.push(folio.guestNationality);
  if (folio.guestIdNumber) idParts.push(`ID/Passport: ${folio.guestIdNumber}`);
  if (idParts.length > 0) {
    const idLine = fitLines(idParts.join("  |  "), regular, 8.5, CONTENT_W / 2 - 28, 1)[0];
    page.drawText(idLine, { x: MARGIN + 14, y: leftY, size: 8.5, font: regular, color: muted });
  }

  // Right: Stay Summary
  let rightY = y - 18;
  const rightColX = midX + 14;
  const rightColW = CONTENT_W / 2 - 28;
  page.drawText("STAY & FOLIO SUMMARY", {
    x: rightColX,
    y: rightY,
    size: 7.5,
    font: bold,
    color: muted,
  });
  rightY -= 16;

  if (folio.reservation) {
    const roomDesc =
      folio.reservation.rooms
        .map((r) => (r.roomTypeName ? `Room ${r.number} (${r.roomTypeName})` : `Room ${r.number}`))
        .join(", ") || "Room Unassigned";
    const roomLine = fitLines(`${folio.reservation.code}  |  ${roomDesc}`, bold, 9.5, rightColW, 1)[0];
    page.drawText(roomLine, { x: rightColX, y: rightY, size: 9.5, font: bold, color: navy });
    rightY -= 14;

    let nightsLabel = "";
    try {
      const n = stayNights(
        new Date(folio.reservation.checkInDate),
        new Date(folio.reservation.checkOutDate)
      );
      nightsLabel = ` (${n} ${n === 1 ? "night" : "nights"})`;
    } catch {
      nightsLabel = "";
    }
    const datesLine = fitLines(
      `${formatDateEat(folio.reservation.checkInDate)} - ${formatDateEat(folio.reservation.checkOutDate)}${nightsLabel}`,
      regular,
      8.5,
      rightColW,
      1
    )[0];
    page.drawText(datesLine, { x: rightColX, y: rightY, size: 8.5, font: regular, color: ink });
    rightY -= 13;

    const paxParts: string[] = [];
    if (typeof folio.reservation.adults === "number") {
      paxParts.push(`${folio.reservation.adults} Adult${folio.reservation.adults === 1 ? "" : "s"}`);
    }
    if (typeof folio.reservation.children === "number" && folio.reservation.children > 0) {
      paxParts.push(`${folio.reservation.children} Child${folio.reservation.children === 1 ? "" : "ren"}`);
    }
    if (folio.extraSharingSummary.activeAdditionalGuests > 0) {
      paxParts.push(`+${folio.extraSharingSummary.activeAdditionalGuests} Extra Sharing`);
    }
    if (paxParts.length > 0) {
      const paxLine = fitLines(paxParts.join(", "), regular, 8.5, rightColW, 1)[0];
      page.drawText(paxLine, { x: rightColX, y: rightY, size: 8.5, font: regular, color: teal });
    }
  } else {
    page.drawText("Walk-in / Direct Folio", {
      x: rightColX,
      y: rightY,
      size: 9.5,
      font: bold,
      color: navy,
    });
    rightY -= 14;
    page.drawText(`Folio ID: ${folio.id.slice(-8).toUpperCase()}`, {
      x: rightColX,
      y: rightY,
      size: 8.5,
      font: regular,
      color: muted,
    });
  }

  y = infoBottom - 22;

  // Itemized Charges Table
  const chargeCols = {
    desc: 185,
    cat: 72,
    qty: 28,
    unit: 74,
    staff: 84,
    total: 80.28,
  };

  function drawChargeHeader(targetPage: PDFPage, topY: number): number {
    targetPage.drawText("ITEMIZED CHARGES", {
      x: MARGIN,
      y: topY,
      size: 9,
      font: bold,
      color: navy,
    });
    const barY = topY - 22;
    targetPage.drawRectangle({ x: MARGIN, y: barY, width: CONTENT_W, height: 18, color: navy });

    let cx = MARGIN + 8;
    const textY = barY + 5.5;
    targetPage.drawText("DESCRIPTION", { x: cx, y: textY, size: 7, font: bold, color: white });
    cx += chargeCols.desc;
    targetPage.drawText("CATEGORY", { x: cx, y: textY, size: 7, font: bold, color: white });
    cx += chargeCols.cat;
    drawRightText(targetPage, "QTY", cx + chargeCols.qty - 4, textY, 7, bold, white);
    cx += chargeCols.qty;
    drawRightText(targetPage, "UNIT PRICE", cx + chargeCols.unit - 4, textY, 7, bold, white);
    cx += chargeCols.unit;
    targetPage.drawText("DATE / STAFF", { x: cx + 6, y: textY, size: 7, font: bold, color: white });
    drawRightText(targetPage, "AMOUNT", MARGIN + CONTENT_W - 8, textY, 7, bold, white);
    return barY;
  }

  y = drawChargeHeader(page, y);

  if (folio.items.length === 0) {
    y -= 24;
    page.drawText("No charges recorded on this folio.", {
      x: MARGIN + 8,
      y,
      size: 8.5,
      font: regular,
      color: muted,
    });
    y -= 14;
  } else {
    folio.items.forEach((item, idx) => {
      const descLines = fitLines(item.description, regular, 8, chargeCols.desc - 14, 2);
      const rowH = descLines.length > 1 ? 28 : 20;

      if (y - rowH < 95) {
        const next = addContinuationPage();
        page = next.page;
        y = drawChargeHeader(page, next.y);
      }

      const rowBottom = y - rowH;
      if (idx % 2 === 1) {
        page.drawRectangle({ x: MARGIN, y: rowBottom, width: CONTENT_W, height: rowH, color: ivory });
      }
      page.drawLine({
        start: { x: MARGIN, y: rowBottom },
        end: { x: MARGIN + CONTENT_W, y: rowBottom },
        thickness: 0.5,
        color: border,
      });

      const baseLineY = y - 13;
      descLines.forEach((line, lIdx) => {
        page.drawText(line, {
          x: MARGIN + 8,
          y: baseLineY - lIdx * 10,
          size: 8,
          font: lIdx === 0 ? bold : regular,
          color: ink,
        });
      });

      let cx = MARGIN + 8 + chargeCols.desc;
      const catLabel = safeText(ITEM_TYPE_LABELS[item.type] ?? item.type);
      page.drawText(catLabel, { x: cx, y: baseLineY, size: 7.5, font: regular, color: muted });
      cx += chargeCols.cat;

      drawRightText(page, String(item.quantity), cx + chargeCols.qty - 4, baseLineY, 8, regular, ink);
      cx += chargeCols.qty;

      drawRightText(page, formatMoney(item.unitPrice), cx + chargeCols.unit - 4, baseLineY, 8, regular, ink);
      cx += chargeCols.unit;

      const staffDate = fitLines(
        `${formatDateEat(item.createdAt)}${item.staffName ? ` - ${item.staffName}` : ""}`,
        regular,
        7.5,
        chargeCols.staff - 8,
        1
      )[0];
      page.drawText(staffDate, { x: cx + 6, y: baseLineY, size: 7.5, font: regular, color: muted });

      drawRightText(
        page,
        formatMoney(item.total),
        MARGIN + CONTENT_W - 8,
        baseLineY,
        8,
        bold,
        item.total < 0 ? danger : navy
      );

      y = rowBottom;
    });
  }

  // Payments Received Table
  if (folio.payments.length > 0) {
    y -= 22;
    if (y < 140) {
      const next = addContinuationPage();
      page = next.page;
      y = next.y;
    }

    const payCols = {
      date: 120,
      method: 88,
      ref: 118,
      cashier: 112,
      amount: 85.28,
    };

    const drawPaymentHeader = (targetPage: PDFPage, topY: number): number => {
      targetPage.drawText("PAYMENTS RECEIVED", {
        x: MARGIN,
        y: topY,
        size: 9,
        font: bold,
        color: navy,
      });
      const barY = topY - 22;
      targetPage.drawRectangle({ x: MARGIN, y: barY, width: CONTENT_W, height: 18, color: navy });

      let cx = MARGIN + 8;
      const textY = barY + 5.5;
      targetPage.drawText("DATE / TIME (EAT)", { x: cx, y: textY, size: 7, font: bold, color: white });
      cx += payCols.date;
      targetPage.drawText("METHOD", { x: cx, y: textY, size: 7, font: bold, color: white });
      cx += payCols.method;
      targetPage.drawText("REFERENCE", { x: cx, y: textY, size: 7, font: bold, color: white });
      cx += payCols.ref;
      targetPage.drawText("RECEIVED BY", { x: cx, y: textY, size: 7, font: bold, color: white });
      drawRightText(targetPage, "AMOUNT", MARGIN + CONTENT_W - 8, textY, 7, bold, white);
      return barY;
    };

    y = drawPaymentHeader(page, y);

    folio.payments.forEach((payment, idx) => {
      const rowH = 20;
      if (y - rowH < 95) {
        const next = addContinuationPage();
        page = next.page;
        y = drawPaymentHeader(page, next.y);
      }
      const rowBottom = y - rowH;
      if (idx % 2 === 1) {
        page.drawRectangle({ x: MARGIN, y: rowBottom, width: CONTENT_W, height: rowH, color: ivory });
      }
      page.drawLine({
        start: { x: MARGIN, y: rowBottom },
        end: { x: MARGIN + CONTENT_W, y: rowBottom },
        thickness: 0.5,
        color: border,
      });

      const lineY = y - 13;
      let cx = MARGIN + 8;
      page.drawText(formatDateTimeEat(payment.createdAt), {
        x: cx,
        y: lineY,
        size: 7.5,
        font: regular,
        color: ink,
      });
      cx += payCols.date;

      page.drawText(fitLines(payment.method, bold, 8, payCols.method - 8, 1)[0], {
        x: cx,
        y: lineY,
        size: 8,
        font: bold,
        color: ink,
      });
      cx += payCols.method;

      page.drawText(fitLines(payment.reference || "-", regular, 8, payCols.ref - 8, 1)[0], {
        x: cx,
        y: lineY,
        size: 8,
        font: regular,
        color: muted,
      });
      cx += payCols.ref;

      page.drawText(
        fitLines(payment.cashierName || "Front Desk", regular, 8, payCols.cashier - 8, 1)[0],
        { x: cx, y: lineY, size: 8, font: regular, color: muted }
      );

      drawRightText(
        page,
        formatMoney(payment.amount),
        MARGIN + CONTENT_W - 8,
        lineY,
        8,
        bold,
        success
      );

      y = rowBottom;
    });
  }

  // Totals Summary + Signatures (ensure enough room on final page)
  if (y < 210) {
    const next = addContinuationPage();
    page = next.page;
    y = next.y;
  }

  y -= 24;
  const summaryW = 236;
  const summaryH = 86;
  const summaryX = MARGIN + CONTENT_W - summaryW;
  const summaryBottom = y - summaryH;

  // Left summary notes beside financial card
  let noteY = y - 12;
  page.drawText("SETTLEMENT NOTES", {
    x: MARGIN,
    y: noteY,
    size: 7.5,
    font: bold,
    color: muted,
  });
  noteY -= 14;
  const settlementNote =
    folio.balance <= 0
      ? "All billed accommodation, dining, and service charges have been settled in full."
      : "Please settle any remaining balance with Front Desk prior to departure.";
  for (const line of fitLines(settlementNote, regular, 8.5, 256, 2)) {
    page.drawText(line, { x: MARGIN, y: noteY, size: 8.5, font: regular, color: ink });
    noteY -= 12;
  }
  if (folio.extraSharingSummary.activeAdditionalGuests > 0) {
    const extraNote = `Extra Sharing: +${folio.extraSharingSummary.activeAdditionalGuests} visitor(s) billed at ${formatMoney(folio.extraSharingRate)}/guest.`;
    for (const line of fitLines(extraNote, regular, 8, 256, 2)) {
      page.drawText(line, { x: MARGIN, y: noteY, size: 8, font: regular, color: teal });
      noteY -= 11;
    }
  }

  // Right financial totals box
  page.drawRectangle({
    x: summaryX,
    y: summaryBottom,
    width: summaryW,
    height: summaryH,
    color: ivory,
    borderColor: border,
    borderWidth: 0.75,
  });

  page.drawText("Total Charges", { x: summaryX + 14, y: y - 22, size: 9, font: regular, color: muted });
  drawRightText(page, formatMoney(folio.required), summaryX + summaryW - 14, y - 22, 9, bold, ink);

  page.drawText("Total Paid", { x: summaryX + 14, y: y - 40, size: 9, font: regular, color: muted });
  drawRightText(page, formatMoney(folio.paid), summaryX + summaryW - 14, y - 40, 9, bold, success);

  page.drawLine({
    start: { x: summaryX + 14, y: y - 52 },
    end: { x: summaryX + summaryW - 14, y: y - 52 },
    thickness: 1,
    color: gold,
  });

  const balanceLabel = folio.balance < 0 ? "Credit Balance" : folio.balance === 0 ? "Settled Balance" : "Balance Due";
  const balanceColor = folio.balance > 0 ? danger : success;
  page.drawText(balanceLabel, {
    x: summaryX + 14,
    y: y - 70,
    size: 10.5,
    font: bold,
    color: navy,
  });
  drawRightText(
    page,
    formatMoney(Math.abs(folio.balance)),
    summaryX + summaryW - 14,
    y - 70,
    11,
    bold,
    balanceColor
  );

  // Signature block & warm hospitality footer on last page
  const sigY = 82;
  page.drawLine({
    start: { x: MARGIN, y: sigY },
    end: { x: MARGIN + 175, y: sigY },
    thickness: 0.75,
    color: border,
  });
  page.drawText("Guest Signature", {
    x: MARGIN,
    y: sigY - 12,
    size: 7.5,
    font: regular,
    color: muted,
  });

  page.drawLine({
    start: { x: PAGE_W - MARGIN - 175, y: sigY },
    end: { x: PAGE_W - MARGIN, y: sigY },
    thickness: 0.75,
    color: border,
  });
  page.drawText("Front Desk / Cashier", {
    x: PAGE_W - MARGIN - 175,
    y: sigY - 12,
    size: 7.5,
    font: regular,
    color: muted,
  });

  // Footer across all pages (zero website URLs!)
  const totalPages = pages.length;
  const thankYou = "Thank you for choosing Axis Hotel Nakuru. We look forward to welcoming you again.";
  const thankYouWidth = regular.widthOfTextAtSize(thankYou, 8);

  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: MARGIN, y: 48 },
      end: { x: PAGE_W - MARGIN, y: 48 },
      thickness: 0.75,
      color: gold,
    });
    p.drawText(thankYou, {
      x: (PAGE_W - thankYouWidth) / 2,
      y: 33,
      size: 8,
      font: regular,
      color: muted,
    });
    drawRightText(
      p,
      `Page ${idx + 1} of ${totalPages}`,
      PAGE_W - MARGIN,
      20,
      7.5,
      regular,
      muted
    );
  });

  doc.setTitle(`Axis Hotel Nakuru - Checkout Invoice ${invoiceRef}`);
  doc.setAuthor("Axis Hotel Nakuru");
  doc.setSubject(`Guest Folio Invoice for ${safeText(folio.guestName)}`);

  return doc.save();
}

export async function downloadCheckoutInvoicePdf(folio: InvoiceFolioData) {
  let logoBytes: ArrayBuffer | null = null;
  try {
    const res = await fetch("/axis-hotel-mark.png");
    if (res.ok) {
      logoBytes = await res.arrayBuffer();
    }
  } catch {
    logoBytes = null;
  }

  const bytes = await buildCheckoutInvoicePdf(folio, logoBytes);
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const blob = new Blob([buffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const code = folio.reservation?.code || folio.id.slice(-8).toUpperCase();
  anchor.href = url;
  anchor.download = `Axis-Hotel-Invoice-${code}.pdf`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
