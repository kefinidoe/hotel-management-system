import { NextResponse } from "next/server";
import type { HousekeepingStatus, RoomStatus } from "@prisma/client";
import { getServerSession } from "next-auth";
import { requireRole, ROLE_GROUPS } from "@/lib/authz";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const ROOM_STATUS_FOR: Record<HousekeepingStatus, RoomStatus> = {
  NEEDS_CLEANING: "DIRTY",
  IN_PROGRESS: "CLEANING",
  READY_FOR_INSPECTION: "CLEANING",
  READY: "AVAILABLE",
};

const VALID_STATUSES = new Set<HousekeepingStatus>([
  "NEEDS_CLEANING",
  "IN_PROGRESS",
  "READY_FOR_INSPECTION",
  "READY",
]);

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.HOUSEKEEPING);
  if (forbidden) return forbidden;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  let status: HousekeepingStatus | undefined;
  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !VALID_STATUSES.has(body.status as HousekeepingStatus)) {
      return NextResponse.json({ error: "Invalid housekeeping status." }, { status: 400 });
    }
    status = body.status as HousekeepingStatus;
  }

  const assigneeId =
    body.assigneeId === undefined
      ? undefined
      : typeof body.assigneeId === "string" && body.assigneeId.trim()
      ? body.assigneeId.trim()
      : null;

  const priority =
    body.priority === undefined
      ? undefined
      : typeof body.priority === "string" && ["low", "normal", "high"].includes(body.priority)
      ? body.priority
      : undefined;

  const existing = await prisma.housekeepingTask.findUnique({
    where: { id },
    include: { room: { select: { id: true, status: true } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "Housekeeping task not found." }, { status: 404 });
  }

  if (assigneeId) {
    const user = await prisma.user.findFirst({
      where: { id: assigneeId, isActive: true },
      select: { id: true },
    });
    if (!user) {
      return NextResponse.json({ error: "Selected staff member is inactive or missing." }, { status: 400 });
    }
  }

  const task = await prisma.$transaction(async (tx) => {
    const updated = await tx.housekeepingTask.update({
      where: { id },
      data: { status, assigneeId, priority },
    });

    if (
      status &&
      existing.room.status !== "OCCUPIED" &&
      existing.room.status !== "MAINTENANCE" &&
      existing.room.status !== "OUT_OF_ORDER"
    ) {
      await tx.room.update({
        where: { id: updated.roomId },
        data: { status: ROOM_STATUS_FOR[status] },
      });
    }

    return updated;
  });

  return NextResponse.json(task);
}
