import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { folioTotals, roundMoney } from "@/lib/billing";

export const DEFAULT_EXTRA_SHARING_RATE = 500;
export const EXTRA_SHARING_SETTING_KEY = "extra_sharing_rate";
export const EXTRA_SHARING_DESCRIPTION = "Extra Sharing / Additional Guest";
export const MAX_ADDITIONAL_GUESTS_PER_ENTRY = 20;

export class ExtraSharingError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export type SerializedExtraSharingCharge = {
  id: string;
  reservationId: string;
  roomId: string;
  roomNumber: string;
  folioId: string;
  folioItemId: string;
  reversalItemId: string | null;
  additionalGuests: number;
  unitRate: number;
  totalAmount: number;
  status: "ACTIVE" | "REVERSED";
  notes: string | null;
  idempotencyKey: string;
  addedById: string;
  addedByName: string;
  reversedById: string | null;
  reversedByName: string | null;
  reversalReason: string | null;
  reversedAt: string | null;
  createdAt: string;
};

export function parseAdditionalGuests(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "") {
    throw new ExtraSharingError("Number of additional guests is required.");
  }
  const value = Number(raw);
  if (
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_ADDITIONAL_GUESTS_PER_ENTRY
  ) {
    throw new ExtraSharingError(
      `Additional guests must be a whole number between 1 and ${MAX_ADDITIONAL_GUESTS_PER_ENTRY}.`
    );
  }
  return value;
}

export function computeExtraSharingTotal(additionalGuests: number, unitRate: number): number {
  return roundMoney(additionalGuests * unitRate);
}

export function formatExtraSharingDescription(roomNumber: string): string {
  return `${EXTRA_SHARING_DESCRIPTION} — Room ${roomNumber}`;
}

export function formatExtraSharingReversalDescription(roomNumber: string): string {
  return `Reversal: ${EXTRA_SHARING_DESCRIPTION} — Room ${roomNumber}`;
}

export function isMissingExtraSharingSchemaError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === "P2021" || error.code === "P2022";
  }
  if (error instanceof Error) {
    return (
      error.message.includes("ExtraSharingCharge") ||
      error.message.includes("HotelSetting") ||
      error.message.includes("EXTRA_SHARING")
    );
  }
  return false;
}

export function serializeExtraSharingCharge(charge: {
  id: string;
  reservationId: string;
  roomId: string;
  room?: { number: string } | null;
  folioId: string;
  folioItemId: string;
  reversalItemId: string | null;
  additionalGuests: number;
  unitRate: Prisma.Decimal | number;
  totalAmount: Prisma.Decimal | number;
  status: "ACTIVE" | "REVERSED";
  notes: string | null;
  idempotencyKey: string;
  addedById: string;
  addedByName: string;
  reversedById: string | null;
  reversedByName: string | null;
  reversalReason: string | null;
  reversedAt: Date | null;
  createdAt: Date;
}): SerializedExtraSharingCharge {
  return {
    id: charge.id,
    reservationId: charge.reservationId,
    roomId: charge.roomId,
    roomNumber: charge.room?.number ?? "",
    folioId: charge.folioId,
    folioItemId: charge.folioItemId,
    reversalItemId: charge.reversalItemId,
    additionalGuests: charge.additionalGuests,
    unitRate: Number(charge.unitRate),
    totalAmount: Number(charge.totalAmount),
    status: charge.status,
    notes: charge.notes,
    idempotencyKey: charge.idempotencyKey,
    addedById: charge.addedById,
    addedByName: charge.addedByName,
    reversedById: charge.reversedById,
    reversedByName: charge.reversedByName,
    reversalReason: charge.reversalReason,
    reversedAt: charge.reversedAt ? charge.reversedAt.toISOString() : null,
    createdAt: charge.createdAt.toISOString(),
  };
}

export function summariseExtraSharingCharges(
  charges: readonly Pick<SerializedExtraSharingCharge, "additionalGuests" | "totalAmount" | "status">[]
) {
  let activeAdditionalGuests = 0;
  let activeTotalAmount = 0;
  let activeCount = 0;
  let reversedCount = 0;
  for (const charge of charges) {
    if (charge.status === "ACTIVE") {
      activeAdditionalGuests += charge.additionalGuests;
      activeTotalAmount = roundMoney(activeTotalAmount + charge.totalAmount);
      activeCount += 1;
    } else {
      reversedCount += 1;
    }
  }
  return {
    activeAdditionalGuests,
    activeTotalAmount,
    activeCount,
    reversedCount,
  };
}

export async function getExtraSharingRate(
  client: Prisma.TransactionClient | typeof prisma = prisma
): Promise<number> {
  try {
    const setting = await client.hotelSetting.findUnique({
      where: { key: EXTRA_SHARING_SETTING_KEY },
      select: { value: true },
    });
    if (!setting) return DEFAULT_EXTRA_SHARING_RATE;
    const parsed = Number(setting.value);
    if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_EXTRA_SHARING_RATE;
    return roundMoney(parsed);
  } catch (error) {
    if (isMissingExtraSharingSchemaError(error)) {
      return DEFAULT_EXTRA_SHARING_RATE;
    }
    throw error;
  }
}

export async function getFolioTotalsSnapshot(tx: Prisma.TransactionClient, folioId: string) {
  const folio = await tx.folio.findUnique({
    where: { id: folioId },
    include: {
      items: { select: { total: true } },
      payments: { where: { status: "COMPLETED" }, select: { amount: true } },
    },
  });
  if (!folio) return { required: 0, paid: 0, balance: 0 };
  return folioTotals(
    folio.items.map((item) => Number(item.total)),
    folio.payments.map((payment) => Number(payment.amount))
  );
}

export async function recordExtraSharingCharge(
  tx: Prisma.TransactionClient,
  params: {
    reservationId: string;
    roomId: string;
    folioId?: string | null;
    additionalGuests: number;
    unitRate?: number;
    notes?: string | null;
    idempotencyKey: string;
    staffId: string;
    staffName: string;
  }
) {
  const existing = await tx.extraSharingCharge.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
    include: { room: { select: { number: true } } },
  });
  if (existing) {
    const totals = await getFolioTotalsSnapshot(tx, existing.folioId);
    return {
      charge: serializeExtraSharingCharge(existing),
      folioTotals: totals,
      deduplicated: true,
    };
  }

  const reservation = await tx.reservation.findUnique({
    where: { id: params.reservationId },
    include: {
      guest: { select: { fullName: true } },
      rooms: { include: { room: { select: { id: true, number: true } } } },
      folios: {
        where: { isClosed: false },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  if (!reservation) {
    throw new ExtraSharingError("Reservation not found.", 404);
  }
  if (reservation.status !== "CHECKED_IN") {
    throw new ExtraSharingError(
      "Extra sharing charges can only be added to an active checked-in stay.",
      400
    );
  }

  const linkedRoom = reservation.rooms.find((rr) => rr.roomId === params.roomId);
  if (!linkedRoom) {
    throw new ExtraSharingError(
      "The selected room is not linked to this reservation.",
      400
    );
  }

  const targetFolio = params.folioId
    ? reservation.folios.find((f) => f.id === params.folioId) ??
      (await tx.folio.findUnique({ where: { id: params.folioId } }))
    : reservation.folios[0];

  if (!targetFolio || targetFolio.reservationId !== reservation.id) {
    throw new ExtraSharingError("No active open folio found for this stay.", 400);
  }
  if (targetFolio.isClosed) {
    throw new ExtraSharingError("Cannot post charges to a closed folio.", 400);
  }

  const additionalGuests = parseAdditionalGuests(params.additionalGuests);
  const unitRate =
    params.unitRate !== undefined && Number.isFinite(params.unitRate) && params.unitRate > 0
      ? roundMoney(params.unitRate)
      : await getExtraSharingRate(tx);
  const totalAmount = computeExtraSharingTotal(additionalGuests, unitRate);
  const roomNumber = linkedRoom.room.number;
  const trimmedNotes = params.notes?.trim() ? params.notes.trim().slice(0, 250) : null;

  const folioItem = await tx.folioItem.create({
    data: {
      folioId: targetFolio.id,
      type: "EXTRA_SHARING",
      description: formatExtraSharingDescription(roomNumber),
      quantity: additionalGuests,
      unitPrice: unitRate,
      taxRate: 0,
      total: totalAmount,
    },
  });

  const charge = await tx.extraSharingCharge.create({
    data: {
      reservationId: reservation.id,
      roomId: linkedRoom.roomId,
      folioId: targetFolio.id,
      folioItemId: folioItem.id,
      additionalGuests,
      unitRate,
      totalAmount,
      status: "ACTIVE",
      notes: trimmedNotes,
      idempotencyKey: params.idempotencyKey,
      addedById: params.staffId,
      addedByName: params.staffName,
    },
    include: {
      room: { select: { number: true } },
    },
  });

  await tx.auditLog.create({
    data: {
      userId: params.staffId,
      action: `Added extra sharing charge (+${additionalGuests} guest${additionalGuests > 1 ? "s" : ""}, KSh ${totalAmount.toLocaleString()}) to Room ${roomNumber} (${reservation.code})`,
      entityType: "ExtraSharingCharge",
      entityId: charge.id,
      after: {
        reservationId: reservation.id,
        reservationCode: reservation.code,
        roomId: linkedRoom.roomId,
        roomNumber,
        folioId: targetFolio.id,
        folioItemId: folioItem.id,
        additionalGuests,
        unitRate,
        totalAmount,
        notes: trimmedNotes,
      },
      reason: trimmedNotes ?? "Additional person sharing room",
    },
  });

  const totals = await getFolioTotalsSnapshot(tx, targetFolio.id);
  return {
    charge: serializeExtraSharingCharge(charge),
    folioTotals: totals,
    deduplicated: false,
    guestName: reservation.guest.fullName,
    roomNumber,
    reservationCode: reservation.code,
  };
}

export async function reverseExtraSharingCharge(
  tx: Prisma.TransactionClient,
  params: {
    chargeId: string;
    reason?: string | null;
    staffId: string;
    staffName: string;
  }
) {
  const charge = await tx.extraSharingCharge.findUnique({
    where: { id: params.chargeId },
    include: {
      room: { select: { number: true } },
      folio: { select: { id: true, isClosed: true } },
      reservation: {
        select: {
          id: true,
          code: true,
          status: true,
          guest: { select: { fullName: true } },
        },
      },
    },
  });

  if (!charge) {
    throw new ExtraSharingError("Extra sharing charge not found.", 404);
  }
  if (charge.status === "REVERSED") {
    throw new ExtraSharingError("This extra sharing charge has already been reversed.", 409);
  }
  if (charge.folio.isClosed) {
    throw new ExtraSharingError("Cannot reverse charges on a closed folio.", 400);
  }

  const trimmedReason = params.reason?.trim()
    ? params.reason.trim().slice(0, 250)
    : "Charge reversed by front desk";
  const unitRate = Number(charge.unitRate);
  const totalAmount = Number(charge.totalAmount);
  const roomNumber = charge.room.number;

  const reversalItem = await tx.folioItem.create({
    data: {
      folioId: charge.folioId,
      type: "EXTRA_SHARING",
      description: formatExtraSharingReversalDescription(roomNumber),
      quantity: charge.additionalGuests,
      unitPrice: -unitRate,
      taxRate: 0,
      total: -totalAmount,
    },
  });

  const updated = await tx.extraSharingCharge.update({
    where: { id: charge.id },
    data: {
      status: "REVERSED",
      reversalItemId: reversalItem.id,
      reversedById: params.staffId,
      reversedByName: params.staffName,
      reversalReason: trimmedReason,
      reversedAt: new Date(),
    },
    include: { room: { select: { number: true } } },
  });

  await tx.auditLog.create({
    data: {
      userId: params.staffId,
      action: `Reversed extra sharing charge (+${charge.additionalGuests} guest${charge.additionalGuests > 1 ? "s" : ""}, -KSh ${totalAmount.toLocaleString()}) on Room ${roomNumber} (${charge.reservation.code})`,
      entityType: "ExtraSharingCharge",
      entityId: charge.id,
      before: {
        status: "ACTIVE",
        totalAmount,
        additionalGuests: charge.additionalGuests,
      },
      after: {
        status: "REVERSED",
        reversalItemId: reversalItem.id,
        totalAmount: -totalAmount,
      },
      reason: trimmedReason,
    },
  });

  const totals = await getFolioTotalsSnapshot(tx, charge.folioId);
  return {
    charge: serializeExtraSharingCharge(updated),
    folioTotals: totals,
    guestName: charge.reservation.guest.fullName,
    roomNumber,
    reservationCode: charge.reservation.code,
  };
}
