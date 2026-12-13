import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { createNotification } from "@/lib/notifications";
import {
  ExtraSharingError,
  getExtraSharingRate,
  isMissingExtraSharingSchemaError,
  parseAdditionalGuests,
  recordExtraSharingCharge,
  serializeExtraSharingCharge,
  summariseExtraSharingCharges,
} from "@/lib/extra-sharing";

export async function GET(req: Request) {
  const session = await requireAuth();
  if (session instanceof NextResponse) return session;

  const forbidden = requireRole(session, ROLE_GROUPS.ALL_STAFF);
  if (forbidden) return forbidden;

  const { searchParams } = new URL(req.url);
  const reservationId = searchParams.get("reservationId")?.trim() ?? "";
  const folioId = searchParams.get("folioId")?.trim() ?? "";
  const roomId = searchParams.get("roomId")?.trim() ?? "";

  if (!reservationId && !folioId && !roomId) {
    return NextResponse.json(
      { error: "reservationId, folioId, or roomId query parameter is required." },
      { status: 400 }
    );
  }

  const rate = await getExtraSharingRate();

  try {
    const rawCharges = await prisma.extraSharingCharge.findMany({
      where: {
        ...(reservationId ? { reservationId } : {}),
        ...(folioId ? { folioId } : {}),
        ...(roomId ? { roomId } : {}),
      },
      include: { room: { select: { number: true } } },
      orderBy: { createdAt: "desc" },
    });

    const charges = rawCharges.map(serializeExtraSharingCharge);
    const summary = summariseExtraSharingCharges(charges);

    return NextResponse.json({
      rate,
      charges,
      summary,
    });
  } catch (error) {
    if (isMissingExtraSharingSchemaError(error)) {
      return NextResponse.json({
        rate,
        charges: [],
        summary: {
          activeAdditionalGuests: 0,
          activeTotalAmount: 0,
          activeCount: 0,
          reversedCount: 0,
        },
      });
    }
    return NextResponse.json(
      { error: "Could not load extra sharing charges." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  const session = await requireAuth();
  if (session instanceof NextResponse) return session;

  const forbidden = requireRole(session, ROLE_GROUPS.GUEST_STAYS);
  if (forbidden) return forbidden;

  let body: {
    reservationId?: unknown;
    roomId?: unknown;
    folioId?: unknown;
    additionalGuests?: unknown;
    notes?: unknown;
    idempotencyKey?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const reservationId = typeof body.reservationId === "string" ? body.reservationId.trim() : "";
  const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
  const folioId = typeof body.folioId === "string" ? body.folioId.trim() : null;
  const notes = typeof body.notes === "string" ? body.notes : null;
  const idempotencyKey =
    typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";

  if (!reservationId || !roomId) {
    return NextResponse.json(
      { error: "Reservation and room are required." },
      { status: 400 }
    );
  }
  if (!idempotencyKey) {
    return NextResponse.json(
      { error: "A unique submission key is required to prevent duplicate charges." },
      { status: 400 }
    );
  }

  let additionalGuests: number;
  try {
    additionalGuests = parseAdditionalGuests(body.additionalGuests);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid additional guest count." },
      { status: 400 }
    );
  }

  try {
    const unitRate = await getExtraSharingRate(prisma);
    const result = await prisma.$transaction(
      async (tx) =>
        recordExtraSharingCharge(tx, {
          unitRate,
          reservationId,
          roomId,
          folioId,
          additionalGuests,
          notes,
          idempotencyKey,
          staffId: session.user.id,
          staffName: session.user.name || session.user.email || "Front Desk",
        }),
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 15_000,
      }
    );

    if (!result.deduplicated) {
      await createNotification(
        "Extra Sharing Charge Added",
        `+${result.charge.additionalGuests} additional guest(s) for Room ${result.roomNumber} (${result.guestName} · ${result.reservationCode}) — KSh ${result.charge.totalAmount.toLocaleString()} recorded by ${result.charge.addedByName}.`,
        `EXTRA_SHARING:${result.charge.id}`
      );
    }

    return NextResponse.json(
      {
        ok: true,
        charge: result.charge,
        folioTotals: result.folioTotals,
        deduplicated: result.deduplicated,
      },
      { status: result.deduplicated ? 200 : 201 }
    );
  } catch (error) {
    if (error instanceof ExtraSharingError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        const existing = await prisma.extraSharingCharge.findUnique({
          where: { idempotencyKey },
          include: { room: { select: { number: true } } },
        });
        if (existing) {
          return NextResponse.json({
            ok: true,
            charge: serializeExtraSharingCharge(existing),
            deduplicated: true,
          });
        }
      }
      if (error.code === "P2034") {
        return NextResponse.json(
          { error: "This folio was updated at the same time. Refresh and try again." },
          { status: 409 }
        );
      }
    }
    if (isMissingExtraSharingSchemaError(error)) {
      return NextResponse.json(
        { error: "Database schema migration for extra sharing has not been applied yet." },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Could not save extra sharing charge." },
      { status: 500 }
    );
  }
}
