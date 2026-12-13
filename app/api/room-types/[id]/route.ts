import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole, ROLE_GROUPS } from "@/lib/authz";
import { parseMoney } from "@/lib/billing";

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

  const name =
    body.name === undefined ? undefined : typeof body.name === "string" ? body.name.trim() : "";
  if (body.name !== undefined && !name) {
    return NextResponse.json({ error: "Name cannot be empty." }, { status: 400 });
  }

  let baseRate: number | undefined;
  if (body.baseRate !== undefined) {
    try {
      baseRate = parseMoney(body.baseRate, "Base rate", { allowZero: true });
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Base rate is invalid." },
        { status: 400 }
      );
    }
  }

  let capacity: number | undefined;
  if (body.capacity !== undefined) {
    capacity = Number(body.capacity);
    if (!Number.isInteger(capacity) || capacity < 1) {
      return NextResponse.json({ error: "Capacity must be a whole number of at least 1." }, { status: 400 });
    }
  }

  const existing = await prisma.roomType.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return NextResponse.json({ error: "Room type not found." }, { status: 404 });

  const roomType = await prisma.roomType.update({
    where: { id },
    data: {
      name,
      description:
        body.description === undefined
          ? undefined
          : typeof body.description === "string"
          ? body.description.trim() || null
          : null,
      baseRate,
      capacity,
    },
  });
  return NextResponse.json({ ...roomType, baseRate: Number(roomType.baseRate) });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  try {
    await prisma.roomType.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "Can't delete a room type that still has rooms assigned to it." },
      { status: 400 }
    );
  }
}
