import { Prisma, type RoomStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole, ROLE_GROUPS } from "@/lib/authz";
import { syncHousekeepingTaskForRoom } from "@/lib/housekeeping";

const ACTIVE_RESERVATION_STATUSES = ["PENDING", "CONFIRMED", "CHECKED_IN"] as const;

class RoomRemovalError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const VALID_ROOM_STATUSES = new Set<RoomStatus>([
  "AVAILABLE",
  "RESERVED",
  "OCCUPIED",
  "DIRTY",
  "CLEANING",
  "READY",
  "MAINTENANCE",
  "OUT_OF_ORDER",
]);

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  let status: RoomStatus | undefined;
  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !VALID_ROOM_STATUSES.has(body.status as RoomStatus)) {
      return NextResponse.json({ error: "Invalid room status." }, { status: 400 });
    }
    status = body.status as RoomStatus;
  }

  const number =
    body.number === undefined ? undefined : typeof body.number === "string" ? body.number.trim() : "";
  if (body.number !== undefined && !number) {
    return NextResponse.json({ error: "Room number cannot be empty." }, { status: 400 });
  }

  const existing = await prisma.room.findUnique({
    where: { id },
    include: {
      reservationRooms: {
        where: { reservation: { status: "CHECKED_IN" } },
        take: 1,
        select: { reservation: { select: { code: true } } },
      },
    },
  });
  if (!existing) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  if (status && status !== "OCCUPIED" && existing.reservationRooms.length > 0) {
    return NextResponse.json(
      {
        error: `Room ${existing.number} has an active checked-in stay (${existing.reservationRooms[0].reservation.code}). Check out the guest before changing room status.`,
      },
      { status: 409 }
    );
  }

  try {
    const room = await prisma.$transaction(async (tx) => {
      const updated = await tx.room.update({
        where: { id },
        data: {
          number,
          floor:
            body.floor === undefined
              ? undefined
              : typeof body.floor === "string"
              ? body.floor.trim() || null
              : null,
          roomTypeId: typeof body.roomTypeId === "string" ? body.roomTypeId : undefined,
          status,
          notes:
            body.notes === undefined
              ? undefined
              : typeof body.notes === "string"
              ? body.notes.trim() || null
              : null,
        },
        include: { roomType: true },
      });
      if (status) {
        await syncHousekeepingTaskForRoom(tx, id, status, {
          resetAssignee: status === "DIRTY" && existing.status !== "DIRTY",
        });
      }
      return updated;
    });
    return NextResponse.json(room);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "Another room already has that number." }, { status: 409 });
    }
    return NextResponse.json({ error: "Could not update room." }, { status: 400 });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  try {
    const room = await prisma.$transaction(
      async (tx) => {
        // Reservation creation uses the same lock. A room therefore cannot be
        // removed while a new reservation is being assigned to it.
        await tx.$queryRaw<Array<{ locked: string }>>`
          SELECT pg_advisory_xact_lock(hashtext('axis-hotel-reservation-create'))::text AS locked
        `;

        const existing = await tx.room.findUnique({
          where: { id },
          select: {
            id: true,
            number: true,
            isActive: true,
            reservationRooms: {
              where: {
                reservation: { status: { in: [...ACTIVE_RESERVATION_STATUSES] } },
              },
              select: {
                reservation: { select: { code: true, status: true } },
              },
              take: 1,
            },
          },
        });

        if (!existing) throw new RoomRemovalError("Room not found.", 404);
        if (!existing.isActive) return existing;

        const blockingReservation = existing.reservationRooms[0]?.reservation;
        if (blockingReservation) {
          throw new RoomRemovalError(
            `Room ${existing.number} cannot be removed while reservation ${blockingReservation.code} is ${blockingReservation.status.toLowerCase().replace("_", " ")}.`,
            409
          );
        }

        return tx.room.update({
          where: { id },
          data: { isActive: false, status: "OUT_OF_ORDER" },
          select: { id: true, number: true, isActive: true },
        });
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 15_000,
      }
    );

    return NextResponse.json({ ok: true, room });
  } catch (error) {
    if (error instanceof RoomRemovalError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json(
        { error: "The room changed at the same time. Refresh and try again." },
        { status: 409 }
      );
    }
    console.error("Room removal failed:", error);
    return NextResponse.json({ error: "Could not remove the room." }, { status: 500 });
  }
}
