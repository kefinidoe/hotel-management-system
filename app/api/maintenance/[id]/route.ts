import { NextResponse } from "next/server";
import type { MaintenanceStatus } from "@prisma/client";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole, ROLE_GROUPS } from "@/lib/authz";
import { syncHousekeepingTaskForRoom } from "@/lib/housekeeping";

const VALID_STATUSES = new Set<MaintenanceStatus>([
  "OPEN",
  "IN_PROGRESS",
  "WAITING_PARTS",
  "COMPLETED",
]);

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.MAINTENANCE);
  if (forbidden) return forbidden;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  let status: MaintenanceStatus | undefined;
  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !VALID_STATUSES.has(body.status as MaintenanceStatus)) {
      return NextResponse.json({ error: "Invalid maintenance status." }, { status: 400 });
    }
    status = body.status as MaintenanceStatus;
  }

  let cost: number | null | undefined = undefined;
  if (body.cost !== undefined) {
    if (body.cost === null || body.cost === "") {
      cost = null;
    } else {
      const parsed = Number(body.cost);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return NextResponse.json({ error: "Repair cost must be zero or greater." }, { status: 400 });
      }
      cost = Math.round(parsed * 100) / 100;
    }
  }

  const assigneeId =
    body.assigneeId === undefined
      ? undefined
      : typeof body.assigneeId === "string" && body.assigneeId.trim()
      ? body.assigneeId.trim()
      : null;

  const existing = await prisma.maintenanceTicket.findUnique({
    where: { id },
    include: { room: { select: { id: true, status: true } } },
  });
  if (!existing) {
    return NextResponse.json({ error: "Maintenance ticket not found." }, { status: 404 });
  }

  const ticket = await prisma.$transaction(async (tx) => {
    const updated = await tx.maintenanceTicket.update({
      where: { id },
      data: {
        status,
        assigneeId,
        priority:
          typeof body.priority === "string" && ["low", "normal", "high"].includes(body.priority)
            ? body.priority
            : undefined,
        description:
          body.description === undefined
            ? undefined
            : typeof body.description === "string"
            ? body.description.trim() || null
            : null,
        cost,
      },
    });

    if (status === "COMPLETED" && updated.roomId && existing.room?.status === "MAINTENANCE") {
      await tx.room.update({ where: { id: updated.roomId }, data: { status: "AVAILABLE" } });
      await syncHousekeepingTaskForRoom(tx, updated.roomId, "AVAILABLE");
    }

    return updated;
  });

  return NextResponse.json(ticket);
}
