import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { Prisma } from "@prisma/client";
import { createNotification } from "@/lib/notifications";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole, ROLE_GROUPS } from "@/lib/authz";
import { rangesOverlap } from "@/lib/dates";
import { blocksGuestPlacement, isBookableToday, ROOM_STATUS_LABELS } from "@/lib/room-status";
import { syncHousekeepingTaskForRoom } from "@/lib/housekeeping";
import {
  accommodationRequired,
  parseMoney,
  roundMoney,
  stayNights,
} from "@/lib/billing";
import {
  computeExtraSharingTotal,
  ExtraSharingError,
  getExtraSharingRate,
  isMissingExtraSharingSchemaError,
  parseAdditionalGuests,
  recordExtraSharingCharge,
} from "@/lib/extra-sharing";

class CheckInError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.GUEST_STAYS);
  if (forbidden) return forbidden;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const reservationId = typeof body.reservationId === "string" ? body.reservationId.trim() : "";
  if (!reservationId) {
    return NextResponse.json({ error: "Reservation is required." }, { status: 400 });
  }

  let amountPaid: number;
  try {
    amountPaid = parseMoney(body.amountPaid ?? 0, "Amount paid", { allowZero: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Amount paid is invalid." },
      { status: 400 }
    );
  }

  const paymentMethodId =
    typeof body.paymentMethodId === "string" ? body.paymentMethodId.trim() : "";
  const reference = typeof body.reference === "string" ? body.reference.trim() : "";
  const newRoomId = typeof body.newRoomId === "string" ? body.newRoomId.trim() : "";

  let extraSharingGuests = 0;
  if (
    body.extraSharingGuests !== undefined &&
    body.extraSharingGuests !== null &&
    body.extraSharingGuests !== "" &&
    Number(body.extraSharingGuests) !== 0
  ) {
    try {
      extraSharingGuests = parseAdditionalGuests(body.extraSharingGuests);
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Extra sharing guest count is invalid." },
        { status: 400 }
      );
    }
  }
  const extraSharingNotes =
    typeof body.extraSharingNotes === "string" ? body.extraSharingNotes : null;
  const extraSharingIdempotencyKey =
    typeof body.extraSharingIdempotencyKey === "string" &&
    body.extraSharingIdempotencyKey.trim()
      ? body.extraSharingIdempotencyKey.trim()
      : `checkin-${reservationId}`;

  try {
    const configuredExtraRate =
      extraSharingGuests > 0 ? await getExtraSharingRate(prisma) : 0;
    const result = await prisma.$transaction(
      async (tx) => {
        const reservation = await tx.reservation.findUnique({
          where: { id: reservationId },
          include: {
            rooms: { include: { room: true } },
            folios: true,
          },
        });
        if (!reservation) {
          throw new CheckInError("Reservation not found.", 404);
        }
        if (reservation.status !== "CONFIRMED" && reservation.status !== "PENDING") {
          throw new CheckInError("Only pending or confirmed reservations can be checked in.");
        }
        if (reservation.folios.some((folio) => !folio.isClosed)) {
          throw new CheckInError("This reservation already has an open folio.", 409);
        }

        let assignedRoom: { id: string; number: string } | null = reservation.rooms[0]
          ? { id: reservation.rooms[0].room.id, number: reservation.rooms[0].room.number }
          : null;

        if (newRoomId && reservation.rooms[0] && newRoomId !== reservation.rooms[0].roomId) {
          const target = await tx.room.findUnique({ where: { id: newRoomId } });
          if (!target || !target.isActive) {
            throw new CheckInError("The replacement room could not be found.", 404);
          }
          if (!isBookableToday(target.status)) {
            throw new CheckInError(
              `Room ${target.number} is ${ROOM_STATUS_LABELS[target.status]} and cannot be used for check-in.`
            );
          }

          const conflictingReservations = await tx.reservation.findMany({
            where: {
              id: { not: reservation.id },
              status: { in: ["PENDING", "CONFIRMED", "CHECKED_IN"] },
              rooms: { some: { roomId: target.id } },
            },
            select: { checkInDate: true, checkOutDate: true },
          });
          if (
            conflictingReservations.some((other) =>
              rangesOverlap(
                reservation.checkInDate,
                reservation.checkOutDate,
                other.checkInDate,
                other.checkOutDate
              )
            )
          ) {
            throw new CheckInError(
              `Room ${target.number} is already booked for these dates. Choose another room.`
            );
          }

          await tx.reservationRoom.update({
            where: { id: reservation.rooms[0].id },
            data: { roomId: target.id },
          });
          assignedRoom = { id: target.id, number: target.number };
        }

        if (assignedRoom) {
          const current = await tx.room.findUnique({
            where: { id: assignedRoom.id },
            select: { status: true, number: true },
          });
          if (current && newRoomId === "" && blocksGuestPlacement(current.status)) {
            throw new CheckInError(
              `Room ${current.number} is ${ROOM_STATUS_LABELS[current.status]}. Choose an available room, or ask housekeeping to finish it first.`
            );
          }
        }

        let nights: number;
        let baseRequired: number;
        const discount = Number(reservation.discount ?? 0);
        try {
          nights = stayNights(reservation.checkInDate, reservation.checkOutDate);
          baseRequired = accommodationRequired(
            reservation.rooms.map((room) => Number(room.rate)),
            nights,
            discount
          );
        } catch (error) {
          throw new CheckInError(
            error instanceof Error ? error.message : "The accommodation charges are invalid."
          );
        }

        const extraRate = configuredExtraRate;
        const extraSharingTotal =
          extraSharingGuests > 0 ? computeExtraSharingTotal(extraSharingGuests, extraRate) : 0;
        const required = roundMoney(baseRequired + extraSharingTotal);

        if (amountPaid > required) {
          throw new CheckInError(
            `Amount paid cannot exceed the required amount of KSh ${required.toLocaleString()}.`
          );
        }

        const method = amountPaid > 0
          ? await tx.paymentMethod.findFirst({
              where: { id: paymentMethodId, isActive: true },
            })
          : null;
        if (amountPaid > 0 && !method) {
          throw new CheckInError("Choose an active payment method for the check-in payment.");
        }

        const folio = await tx.folio.create({
          data: { guestId: reservation.guestId, reservationId: reservation.id },
        });

        for (const reservationRoom of reservation.rooms) {
          const unitPrice = Number(reservationRoom.rate);
          const roomNumber =
            assignedRoom && reservationRoom.roomId === reservation.rooms[0]?.roomId
              ? assignedRoom.number
              : reservationRoom.room.number;
          await tx.folioItem.create({
            data: {
              folioId: folio.id,
              type: "ROOM_CHARGE",
              description: `Room ${roomNumber} — ${nights} night(s)`,
              quantity: nights,
              unitPrice,
              taxRate: 0,
              total: roundMoney(unitPrice * nights),
            },
          });
        }

        if (discount > 0) {
          await tx.folioItem.create({
            data: {
              folioId: folio.id,
              type: "DISCOUNT",
              description: "Discount",
              quantity: 1,
              unitPrice: discount,
              taxRate: 0,
              total: -discount,
            },
          });
        }

        if (amountPaid > 0 && method) {
          await tx.payment.create({
            data: {
              folioId: folio.id,
              paymentMethodId: method.id,
              amount: amountPaid,
              reference: reference || null,
              status: "COMPLETED",
              cashierId: session.user.id,
            },
          });
        }

        await tx.reservation.update({
          where: { id: reservation.id },
          data: {
            status: "CHECKED_IN",
            paymentMode: method?.name ?? reservation.paymentMode,
          },
        });

        if (extraSharingGuests > 0 && assignedRoom) {
          await recordExtraSharingCharge(tx, {
            reservationId: reservation.id,
            roomId: assignedRoom.id,
            folioId: folio.id,
            additionalGuests: extraSharingGuests,
            unitRate: extraRate,
            notes: extraSharingNotes,
            idempotencyKey: extraSharingIdempotencyKey,
            staffId: session.user.id,
            staffName: session.user.name || session.user.email || "Front Desk",
          });
        }

        for (const reservationRoom of reservation.rooms) {
          const roomId =
            assignedRoom && reservationRoom.roomId === reservation.rooms[0]?.roomId
              ? assignedRoom.id
              : reservationRoom.roomId;
          await tx.room.update({
            where: { id: roomId },
            data: { status: "OCCUPIED" },
          });
          await syncHousekeepingTaskForRoom(tx, roomId, "OCCUPIED");
        }

        return {
          folioId: folio.id,
          required,
          paid: amountPaid,
          balance: roundMoney(required - amountPaid),
          notificationBody: `Reservation ${reservation.code} (${assignedRoom?.number || reservation.rooms[0]?.room.number || "room"}) checked in.${extraSharingGuests > 0 ? ` Includes +${extraSharingGuests} extra sharing guest(s) (KSh ${extraSharingTotal.toLocaleString()}).` : ""}`,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 15_000,
      }
    );

    await createNotification("Guest Checked In", result.notificationBody);
    const { notificationBody: _unusedNotification, ...responsePayload } = result;
    return NextResponse.json({ ok: true, ...responsePayload }, { status: 201 });
  } catch (error) {
    if (error instanceof CheckInError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof ExtraSharingError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (isMissingExtraSharingSchemaError(error)) {
      return NextResponse.json(
        { error: "Database schema migration for extra sharing has not been applied yet." },
        { status: 503 }
      );
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json(
        { error: "This reservation changed while checking in. Refresh and try again." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Could not check in the guest." }, { status: 500 });
  }
}
