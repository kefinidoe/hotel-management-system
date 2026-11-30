import { prisma } from "@/lib/prisma";
import RoomsClient from "@/components/rooms/RoomsClient";
import { requirePageRole } from "@/lib/page-auth";
import { ROLE_GROUPS } from "@/lib/permissions";
import { folioTotals, roundMoney } from "@/lib/billing";
import {
  getExtraSharingRate,
  isMissingExtraSharingSchemaError,
} from "@/lib/extra-sharing";

export const dynamic = "force-dynamic";

export default async function RoomsPage({
  searchParams,
}: {
  searchParams?: Promise<{ highlight?: string }>;
}) {
  const session = await requirePageRole(ROLE_GROUPS.ALL_STAFF);
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const initialHighlightId =
    typeof resolvedSearchParams?.highlight === "string"
      ? resolvedSearchParams.highlight
      : null;
  const [rooms, roomTypes, extraSharingRate, activeRoomStays] = await Promise.all([
    prisma.room.findMany({
      relationLoadStrategy: "join",
      where: { isActive: true },
      include: { roomType: true },
      orderBy: { number: "asc" },
    }),
    prisma.roomType.findMany({ orderBy: { name: "asc" } }),
    getExtraSharingRate(),
    prisma.reservationRoom.findMany({
      where: {
        reservation: { status: "CHECKED_IN" },
      },
      include: {
        reservation: {
          include: {
            guest: { select: { fullName: true } },
            folios: {
              where: { isClosed: false },
              include: {
                items: { select: { total: true } },
                payments: {
                  where: { status: "COMPLETED" },
                  select: { amount: true },
                },
              },
            },
          },
        },
      },
      orderBy: { reservation: { checkInDate: "desc" } },
    }),
  ]);

  const extraByRoom = new Map<string, { guests: number; total: number }>();
  try {
    const activeCharges = await prisma.extraSharingCharge.findMany({
      where: {
        status: "ACTIVE",
        reservation: { status: "CHECKED_IN" },
      },
      select: {
        roomId: true,
        additionalGuests: true,
        totalAmount: true,
      },
    });
    for (const c of activeCharges) {
      const current = extraByRoom.get(c.roomId) ?? { guests: 0, total: 0 };
      current.guests += c.additionalGuests;
      current.total = roundMoney(current.total + Number(c.totalAmount));
      extraByRoom.set(c.roomId, current);
    }
  } catch (error) {
    if (!isMissingExtraSharingSchemaError(error)) {
      throw error;
    }
  }

  const stayByRoomId = new Map<
    string,
    {
      reservationId: string;
      reservationCode: string;
      guestName: string;
      checkInDate: string;
      checkOutDate: string;
      roomRate: number;
      folioId: string | null;
      folioRequired: number;
      folioPaid: number;
      folioBalance: number;
      extraSharingGuests: number;
      extraSharingTotal: number;
    }
  >();

  for (const rr of activeRoomStays) {
    if (stayByRoomId.has(rr.roomId)) continue;
    const openFolio = rr.reservation.folios[0] ?? null;
    const totals = openFolio
      ? folioTotals(
          openFolio.items.map((item) => Number(item.total)),
          openFolio.payments.map((payment) => Number(payment.amount))
        )
      : { required: 0, paid: 0, balance: 0 };
    const extra = extraByRoom.get(rr.roomId) ?? { guests: 0, total: 0 };
    stayByRoomId.set(rr.roomId, {
      reservationId: rr.reservation.id,
      reservationCode: rr.reservation.code,
      guestName: rr.reservation.guest.fullName,
      checkInDate: rr.reservation.checkInDate.toISOString(),
      checkOutDate: rr.reservation.checkOutDate.toISOString(),
      roomRate: Number(rr.rate),
      folioId: openFolio?.id ?? null,
      folioRequired: totals.required,
      folioPaid: totals.paid,
      folioBalance: totals.balance,
      extraSharingGuests: extra.guests,
      extraSharingTotal: extra.total,
    });
  }

  const initialRooms = rooms.map((r) => ({
    id: r.id,
    number: r.number,
    floor: r.floor,
    status: r.status,
    notes: r.notes,
    roomTypeId: r.roomTypeId,
    roomTypeName: r.roomType.name,
    activeStay: stayByRoomId.get(r.id) ?? null,
  }));

  const initialRoomTypes = roomTypes.map((rt) => ({
    id: rt.id,
    name: rt.name,
    description: rt.description,
    baseRate: Number(rt.baseRate),
    capacity: rt.capacity,
  }));

  return (
    <RoomsClient
      initialRooms={initialRooms}
      initialRoomTypes={initialRoomTypes}
      initialExtraSharingRate={extraSharingRate}
      currentUserRole={session.user.role}
      initialHighlightId={initialHighlightId}
    />
  );
}
