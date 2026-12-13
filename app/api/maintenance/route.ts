import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole, ROLE_GROUPS } from "@/lib/authz";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.MAINTENANCE);
  if (forbidden) return forbidden;

  const tickets = await prisma.maintenanceTicket.findMany({
    include: { room: true, assignee: true },
    orderBy: { updatedAt: "desc" },
  });

  return NextResponse.json(
    tickets.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      priority: t.priority,
      status: t.status,
      cost: t.cost ? Number(t.cost) : null,
      roomId: t.roomId,
      roomNumber: t.room?.number ?? null,
      assigneeId: t.assigneeId,
      assigneeName: t.assignee?.name ?? null,
      updatedAt: t.updatedAt.toISOString(),
    }))
  );
}

export async function POST(req: Request) {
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

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) {
    return NextResponse.json({ error: "A ticket title is required." }, { status: 400 });
  }

  const priority =
    typeof body.priority === "string" && ["low", "normal", "high"].includes(body.priority)
      ? body.priority
      : "normal";
  const description =
    typeof body.description === "string" && body.description.trim()
      ? body.description.trim()
      : null;

  const roomId = typeof body.roomId === "string" && body.roomId.trim() ? body.roomId.trim() : null;
  if (roomId) {
    const activeRoom = await prisma.room.findFirst({
      where: { id: roomId, isActive: true },
      select: { id: true, number: true, status: true },
    });
    if (!activeRoom) {
      return NextResponse.json(
        { error: "That room is no longer part of the active hotel inventory." },
        { status: 400 }
      );
    }
    if (body.takeOutOfService && activeRoom.status === "OCCUPIED") {
      return NextResponse.json(
        { error: `Room ${activeRoom.number} is currently occupied and cannot be taken out of service before checkout.` },
        { status: 409 }
      );
    }
  }

  const ticket = await prisma.$transaction(async (tx) => {
    const created = await tx.maintenanceTicket.create({
      data: { title, description, priority, roomId, status: "OPEN" },
    });

    if (roomId && body.takeOutOfService) {
      await tx.room.update({ where: { id: roomId }, data: { status: "MAINTENANCE" } });
    }
    return created;
  });

  return NextResponse.json(ticket, { status: 201 });
}
