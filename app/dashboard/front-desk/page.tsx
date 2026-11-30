import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import FrontDeskClient from "@/components/frontdesk/FrontDeskClient";
import { requirePageRole } from "@/lib/page-auth";
import { ROLE_GROUPS } from "@/lib/permissions";
import { isBookableToday } from "@/lib/room-status";
import { getCheckoutDeadline, isOverdue } from "@/lib/dates";
import {
  accommodationRequired,
  folioTotals,
  roundMoney,
  stayNights,
} from "@/lib/billing";
import {
  getExtraSharingRate,
  isMissingExtraSharingSchemaError,
} from "@/lib/extra-sharing";

export const dynamic = "force-dynamic";

const frontDeskInclude = {
  guest: true,
  rooms: { include: { room: true } },
  folios: {
    include: {
      items: { select: { total: true } },
      payments: {
        where: { status: "COMPLETED" },
        select: { amount: true },
      },
    },
  },
} satisfies Prisma.ReservationInclude;

type FrontDeskReservation = Prisma.ReservationGetPayload<{
  include: typeof frontDeskInclude;
}>;

function startOfToday() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date;
}

function endOfToday() {
  const date = startOfToday();
  date.setDate(date.getDate() + 1);
  return date;
}

function serializeReservation(
  reservation: FrontDeskReservation,
  extraByReservation: Map<string, { guests: number; total: number }>
) {
  const openFolio = reservation.folios.find((folio) => !folio.isClosed);
  const totals = openFolio
    ? folioTotals(
        openFolio.items.map((item) => Number(item.total)),
        openFolio.payments.map((payment) => Number(payment.amount))
      )
    : (() => {
        const required = accommodationRequired(
          reservation.rooms.map((room) => Number(room.rate)),
          stayNights(reservation.checkInDate, reservation.checkOutDate),
          Number(reservation.discount ?? 0)
        );
        return { required, paid: 0, balance: required };
      })();

  const deadline = getCheckoutDeadline(reservation.checkOutDate);
  const overdue = reservation.status === "CHECKED_IN" && isOverdue(reservation.checkOutDate);
  const extra = extraByReservation.get(reservation.id) ?? { guests: 0, total: 0 };

  return {
    id: reservation.id,
    code: reservation.code,
    guestName: reservation.guest.fullName,
    checkInDate: reservation.checkInDate.toISOString(),
    checkOutDate: reservation.checkOutDate.toISOString(),
    checkoutDeadline: deadline.toISOString(),
    isOverdue: overdue,
    roomId: reservation.rooms[0]?.room.id ?? "",
    roomNumbers: reservation.rooms.map((room) => room.room.number).join(", "),
    openFolioId: openFolio?.id ?? null,
    requiredAmount: totals.required,
    paidAmount: totals.paid,
    balance: totals.balance,
    nightlyRateTotal: roundMoney(
      reservation.rooms.reduce((sum, room) => sum + Number(room.rate), 0)
    ),
    extraSharingGuests: extra.guests,
    extraSharingTotal: extra.total,
  };
}

export default async function FrontDeskPage() {
  const session = await requirePageRole(ROLE_GROUPS.FRONT_DESK);
  const todayStart = startOfToday();
  const todayEnd = endOfToday();

  const [reservations, rooms, extraSharingRate] = await Promise.all([
    prisma.reservation.findMany({
      relationLoadStrategy: "join",
      where: {
        OR: [
          {
            checkInDate: { gte: todayStart, lt: todayEnd },
            status: { in: ["CONFIRMED", "PENDING"] },
          },
          { status: "CHECKED_IN" },
        ],
      },
      include: frontDeskInclude,
      orderBy: { checkInDate: "asc" },
    }),
    prisma.room.findMany({
      relationLoadStrategy: "join",
      where: { isActive: true },
      include: { roomType: true },
      orderBy: { number: "asc" },
    }),
    getExtraSharingRate(),
  ]);

  const extraByReservation = new Map<string, { guests: number; total: number }>();
  try {
    const activeCharges = await prisma.extraSharingCharge.findMany({
      where: {
        status: "ACTIVE",
        reservation: { status: "CHECKED_IN" },
      },
      select: {
        reservationId: true,
        additionalGuests: true,
        totalAmount: true,
      },
    });
    for (const charge of activeCharges) {
      const current = extraByReservation.get(charge.reservationId) ?? { guests: 0, total: 0 };
      current.guests += charge.additionalGuests;
      current.total = roundMoney(current.total + Number(charge.totalAmount));
      extraByReservation.set(charge.reservationId, current);
    }
  } catch (error) {
    if (!isMissingExtraSharingSchemaError(error)) {
      throw error;
    }
  }

  const arrivals = reservations.filter(
    (reservation) =>
      (reservation.status === "CONFIRMED" || reservation.status === "PENDING") &&
      reservation.checkInDate >= todayStart &&
      reservation.checkInDate < todayEnd
  );

  const inHouse = reservations.filter(
    (reservation) => reservation.status === "CHECKED_IN"
  );

  const departures = inHouse
    .filter(
      (reservation) =>
        reservation.checkOutDate >= todayStart &&
        reservation.checkOutDate < todayEnd
    )
    .sort(
      (left, right) =>
        left.checkOutDate.getTime() - right.checkOutDate.getTime()
    );

  return (
    <FrontDeskClient
      currentUserRole={session.user.role}
      extraSharingRate={extraSharingRate}
      arrivals={arrivals.map((r) => serializeReservation(r, extraByReservation))}
      departures={departures.map((r) => serializeReservation(r, extraByReservation))}
      inHouse={inHouse.map((r) => serializeReservation(r, extraByReservation))}
      availableRoomsCount={rooms.filter((room) => isBookableToday(room.status)).length}
      rooms={rooms.map((room) => ({
        id: room.id,
        number: room.number,
        floor: room.floor,
        status: room.status,
        roomTypeName: room.roomType.name,
        baseRate: Number(room.roomType.baseRate),
      }))}
    />
  );
}
