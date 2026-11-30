import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { createNotification } from "@/lib/notifications";
import {
  ExtraSharingError,
  isMissingExtraSharingSchemaError,
  reverseExtraSharingCharge,
} from "@/lib/extra-sharing";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await requireAuth();
  if (session instanceof NextResponse) return session;

  const forbidden = requireRole(session, ROLE_GROUPS.GUEST_STAYS);
  if (forbidden) return forbidden;

  let reason: string | null = null;
  try {
    const body = await req.json();
    if (typeof body?.reason === "string") reason = body.reason;
  } catch {
    // Optional body
  }

  try {
    const result = await prisma.$transaction(
      async (tx) =>
        reverseExtraSharingCharge(tx, {
          chargeId: id,
          reason,
          staffId: session.user.id,
          staffName: session.user.name || session.user.email || "Front Desk",
        }),
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        timeout: 15_000,
      }
    );

    await createNotification(
      "Extra Sharing Charge Reversed",
      `Reversed KSh ${result.charge.totalAmount.toLocaleString()} extra sharing charge for Room ${result.roomNumber} (${result.guestName} · ${result.reservationCode}). Reason: ${result.charge.reversalReason ?? "N/A"}`,
      `EXTRA_SHARING_REV:${result.charge.id}`
    );

    return NextResponse.json({
      ok: true,
      charge: result.charge,
      folioTotals: result.folioTotals,
    });
  } catch (error) {
    if (error instanceof ExtraSharingError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json(
        { error: "This charge changed while reversing. Refresh and try again." },
        { status: 409 }
      );
    }
    if (isMissingExtraSharingSchemaError(error)) {
      return NextResponse.json(
        { error: "Database schema migration for extra sharing has not been applied yet." },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Could not reverse extra sharing charge." },
      { status: 500 }
    );
  }
}
