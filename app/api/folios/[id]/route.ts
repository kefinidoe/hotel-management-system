import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { folioTotals } from "@/lib/billing";
import {
  getExtraSharingRate,
  isMissingExtraSharingSchemaError,
  serializeExtraSharingCharge,
  summariseExtraSharingCharges,
  type SerializedExtraSharingCharge,
} from "@/lib/extra-sharing";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const forbidden = requireRole(auth, ROLE_GROUPS.ACCOMMODATION_PAYMENTS);
  if (forbidden) return forbidden;

  const folio = await prisma.folio.findUnique({
    where: { id },
    include: {
      guest: true,
      reservation: {
        include: {
          createdBy: { select: { name: true } },
          rooms: {
            include: {
              room: {
                select: {
                  id: true,
                  number: true,
                  roomType: { select: { name: true } },
                },
              },
            },
          },
        },
      },
      items: { orderBy: { createdAt: "asc" } },
      payments: {
        where: { status: "COMPLETED" },
        include: {
          paymentMethod: true,
          cashier: { select: { name: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!folio) return NextResponse.json({ error: "Folio not found." }, { status: 404 });

  const extraSharingRate = await getExtraSharingRate();
  let extraSharingCharges: SerializedExtraSharingCharge[] = [];
  const itemStaffMap = new Map<string, string>();
  try {
    const rawCharges = await prisma.extraSharingCharge.findMany({
      where: { folioId: folio.id },
      include: { room: { select: { number: true } } },
      orderBy: { createdAt: "desc" },
    });
    extraSharingCharges = rawCharges.map(serializeExtraSharingCharge);
    for (const charge of rawCharges) {
      itemStaffMap.set(charge.folioItemId, charge.addedByName);
      if (charge.reversalItemId && charge.reversedByName) {
        itemStaffMap.set(charge.reversalItemId, charge.reversedByName);
      }
    }
  } catch (error) {
    if (!isMissingExtraSharingSchemaError(error)) {
      throw error;
    }
  }

  const totals = folioTotals(
    folio.items.map((item) => Number(item.total)),
    folio.payments.map((payment) => Number(payment.amount))
  );

  return NextResponse.json({
    id: folio.id,
    guestName: folio.guest.fullName,
    guestPhone: folio.guest.phone,
    guestEmail: folio.guest.email,
    guestIdNumber: folio.guest.idNumber,
    guestNationality: folio.guest.nationality,
    isClosed: folio.isClosed,
    reservation: folio.reservation
      ? {
          id: folio.reservation.id,
          code: folio.reservation.code,
          status: folio.reservation.status,
          checkInDate: folio.reservation.checkInDate.toISOString(),
          checkOutDate: folio.reservation.checkOutDate.toISOString(),
          adults: folio.reservation.adults,
          children: folio.reservation.children,
          rooms: folio.reservation.rooms.map((rr) => ({
            id: rr.room.id,
            number: rr.room.number,
            roomTypeName: rr.room.roomType.name,
            rate: Number(rr.rate),
          })),
        }
      : null,
    items: folio.items.map((item) => ({
      id: item.id,
      type: item.type,
      description: item.description,
      quantity: item.quantity,
      unitPrice: Number(item.unitPrice),
      total: Number(item.total),
      createdAt: item.createdAt.toISOString(),
      staffName:
        itemStaffMap.get(item.id) ??
        (item.type === "ROOM_CHARGE" || item.type === "DISCOUNT"
          ? folio.reservation?.createdBy?.name ?? "Front Desk"
          : null),
    })),
    payments: folio.payments.map((payment) => ({
      id: payment.id,
      amount: Number(payment.amount),
      method: payment.paymentMethod.name,
      reference: payment.reference,
      cashierName: payment.cashier?.name ?? null,
      createdAt: payment.createdAt.toISOString(),
    })),
    extraSharingRate,
    extraSharingSummary: summariseExtraSharingCharges(extraSharingCharges),
    extraSharingCharges,
    required: totals.required,
    total: totals.required,
    paid: totals.paid,
    balance: totals.balance,
  });
}
