import { NextResponse } from "next/server";
import type { WastageReason } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";

const WASTAGE_REASONS = new Set<WastageReason>([
  "SPOILAGE",
  "EXPIRED",
  "BURNT",
  "DAMAGED",
  "PREP_WASTE",
  "OTHER",
]);

class WastageError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export async function GET() {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  const wastages = await prisma.wastage.findMany({
    include: { inventoryItem: true, recordedBy: true, accountableUser: true },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  return NextResponse.json(
    wastages.map((wastage) => ({
      id: wastage.id,
      itemName: wastage.inventoryItem.name,
      unit: wastage.inventoryItem.unit,
      quantity: Number(wastage.quantity),
      reason: wastage.reason,
      department: wastage.department,
      accountableName:
        wastage.accountableName ??
        wastage.accountableUser?.name ??
        "Not recorded (legacy entry)",
      recordedByName: wastage.recordedBy.name,
      createdAt: wastage.createdAt,
      value: Math.round(
        Number(wastage.quantity) * Number(wastage.inventoryItem.costPerUnit)
      ),
    }))
  );
}

export async function POST(req: Request) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const inventoryItemId =
    typeof body.inventoryItemId === "string" ? body.inventoryItemId.trim() : "";
  const quantity = Number(body.quantity);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const department =
    typeof body.department === "string" ? body.department.trim() : "";
  const requestedAccountableUserId =
    typeof body.accountableUserId === "string"
      ? body.accountableUserId.trim()
      : "";
  const manualAccountableName =
    typeof body.accountableName === "string" ? body.accountableName.trim() : "";

  if (
    !inventoryItemId ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !WASTAGE_REASONS.has(reason as WastageReason)
  ) {
    return NextResponse.json(
      { error: "Item, a positive quantity, and a valid reason are required." },
      { status: 400 }
    );
  }

  let accountableUserId: string | null = null;
  let accountableName = manualAccountableName;
  let accountableDepartment: string | null = null;

  if (requestedAccountableUserId) {
    const accountableUser = await prisma.user.findUnique({
      where: { id: requestedAccountableUserId },
      select: { id: true, name: true, department: true, isActive: true },
    });
    if (!accountableUser || !accountableUser.isActive) {
      return NextResponse.json(
        { error: "Choose an active staff member who is accountable for the wastage." },
        { status: 400 }
      );
    }
    accountableUserId = accountableUser.id;
    accountableName = accountableUser.name;
    accountableDepartment = accountableUser.department;
  }

  if (!accountableName) {
    return NextResponse.json(
      { error: "Choose or enter the person accountable for this wastage." },
      { status: 400 }
    );
  }
  if (accountableName.length > 120) {
    return NextResponse.json(
      { error: "The accountable person's name is too long." },
      { status: 400 }
    );
  }
  if (department.length > 100) {
    return NextResponse.json(
      { error: "The department name is too long." },
      { status: 400 }
    );
  }

  const savedDepartment = department || accountableDepartment || null;

  try {
    const wastage = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ locked: string }>>`
        SELECT pg_advisory_xact_lock(hashtext('axis-hotel-inventory'))::text AS locked
      `;

      const item = await tx.inventoryItem.findUnique({
        where: { id: inventoryItemId },
      });
      if (!item) {
        throw new WastageError("Inventory item not found.", 404);
      }
      if (!item.isActive) {
        throw new WastageError("This inventory item is inactive.", 400);
      }

      const before = Number(item.currentStock);
      if (quantity > before + 1e-9) {
        throw new WastageError(
          `Only ${before} ${item.unit} of "${item.name}" in stock — can't log wastage of ${quantity}. If the physical count is actually lower, use Adjust Stock instead.`,
          400
        );
      }
      const after = Math.max(0, Math.round((before - quantity) * 100) / 100);

      const created = await tx.wastage.create({
        data: {
          inventoryItemId,
          quantity,
          reason: reason as WastageReason,
          department: savedDepartment,
          recordedById: auth.user.id,
          accountableUserId,
          accountableName,
        },
      });

      await tx.inventoryItem.update({
        where: { id: inventoryItemId },
        data: { currentStock: after },
      });

      await tx.stockMovement.create({
        data: {
          inventoryItemId,
          type: "WASTAGE",
          quantity: -quantity,
          beforeQty: before,
          afterQty: after,
          reference: `Wastage: ${reason} — Accountable: ${accountableName}`,
          userId: auth.user.id,
        },
      });

      return created;
    });

    return NextResponse.json(
      { ...wastage, accountableName },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof WastageError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Could not record wastage." }, { status: 500 });
  }
}
