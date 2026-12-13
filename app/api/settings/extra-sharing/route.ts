import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { parseMoney, roundMoney } from "@/lib/billing";
import {
  EXTRA_SHARING_SETTING_KEY,
  getExtraSharingRate,
  isMissingExtraSharingSchemaError,
} from "@/lib/extra-sharing";

export async function GET() {
  const session = await requireAuth();
  if (session instanceof NextResponse) return session;

  const rate = await getExtraSharingRate();
  return NextResponse.json({ rate });
}

export async function PUT(req: Request) {
  const session = await requireAuth();
  if (session instanceof NextResponse) return session;

  const forbidden = requireRole(session, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  let body: { rate?: unknown; reason?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  let newRate: number;
  try {
    newRate = roundMoney(parseMoney(body.rate, "Extra sharing rate"));
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid extra sharing rate." },
      { status: 400 }
    );
  }

  const reason =
    typeof body.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 250)
      : "Management updated extra sharing rate";

  try {
    const previousRate = await getExtraSharingRate(prisma);
    const result = await prisma.$transaction(async (tx) => {
      const setting = await tx.hotelSetting.upsert({
        where: { key: EXTRA_SHARING_SETTING_KEY },
        update: {
          value: String(newRate),
          updatedById: session.user.id,
        },
        create: {
          key: EXTRA_SHARING_SETTING_KEY,
          value: String(newRate),
          updatedById: session.user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: `Updated extra sharing rate from KSh ${previousRate} to KSh ${newRate}`,
          entityType: "HotelSetting",
          entityId: EXTRA_SHARING_SETTING_KEY,
          before: { rate: previousRate },
          after: { rate: newRate },
          reason,
        },
      });

      return { rate: Number(setting.value), previousRate };
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (isMissingExtraSharingSchemaError(error)) {
      return NextResponse.json(
        { error: "Database schema migration for extra sharing has not been applied yet." },
        { status: 503 }
      );
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json(
        { error: "Rate update conflicted with another request. Please try again." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Could not update extra sharing rate." }, { status: 500 });
  }
}
