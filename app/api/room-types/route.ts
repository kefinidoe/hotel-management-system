import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole, ROLE_GROUPS } from "@/lib/authz";
import { parseMoney } from "@/lib/billing";
import { isMealPlan } from "@/lib/tariffs";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const roomTypes = await prisma.roomType.findMany({ orderBy: { name: "asc" } });
  return NextResponse.json(roomTypes.map((rt) => ({ ...rt, baseRate: Number(rt.baseRate) })));
}

export async function POST(req: Request) {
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

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || body.baseRate === undefined) {
    return NextResponse.json({ error: "Name and base rate are required." }, { status: 400 });
  }

  let baseRate: number;
  try {
    baseRate = parseMoney(body.baseRate, "Base rate", { allowZero: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Base rate is invalid." },
      { status: 400 }
    );
  }

  const capacity = body.capacity === undefined ? 2 : Number(body.capacity);
  if (!Number.isInteger(capacity) || capacity < 1) {
    return NextResponse.json({ error: "Capacity must be a whole number of at least 1." }, { status: 400 });
  }

  const mealPlan = isMealPlan(body.mealPlan) ? body.mealPlan : null;

  const roomType = await prisma.roomType.create({
    data: {
      name,
      description: typeof body.description === "string" ? body.description.trim() || null : null,
      baseRate,
      capacity,
      mealPlan,
    },
  });
  return NextResponse.json({ ...roomType, baseRate: Number(roomType.baseRate) }, { status: 201 });
}
