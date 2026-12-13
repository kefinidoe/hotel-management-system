import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { hasMenuItemStockColumns } from "@/lib/inventory";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  const supportsDirectStock = await hasMenuItemStockColumns(prisma);

  let item: {
    id: string;
    sku: string;
    name: string;
    category: string;
    unit: string;
    currentStock: unknown;
    reorderLevel: unknown;
    costPerUnit: unknown;
    supplier: string | null;
    isActive: boolean;
    stockMovements: Array<{
      id: string;
      type: string;
      quantity: unknown;
      beforeQty: unknown;
      afterQty: unknown;
      reference: string | null;
      user: { name: string } | null;
      createdAt: Date;
    }>;
    recipeIngredients: Array<{
      quantity: unknown;
      recipe: { portions: number; menuItem: { name: string } };
    }>;
    menuItems?: Array<{
      id: string;
      name: string;
      stockDeductionQty: unknown;
    }>;
  } | null = null;

  if (supportsDirectStock) {
    item = await prisma.inventoryItem.findUnique({
      where: { id },
      include: {
        stockMovements: { orderBy: { createdAt: "desc" }, take: 50, include: { user: true } },
        recipeIngredients: { include: { recipe: { select: { portions: true, menuItem: { select: { name: true } } } } } },
        menuItems: {
          where: { isActive: true },
          select: { id: true, name: true, stockDeductionQty: true },
        },
      },
    });
  } else {
    item = await prisma.inventoryItem.findUnique({
      where: { id },
      include: {
        stockMovements: { orderBy: { createdAt: "desc" }, take: 50, include: { user: true } },
        recipeIngredients: { include: { recipe: { select: { portions: true, menuItem: { select: { name: true } } } } } },
      },
    });
  }

  if (!item) return NextResponse.json({ error: "Item not found." }, { status: 404 });

  return NextResponse.json({
    id: item.id,
    sku: item.sku,
    name: item.name,
    category: item.category,
    unit: item.unit,
    currentStock: Number(item.currentStock),
    reorderLevel: Number(item.reorderLevel),
    costPerUnit: Number(item.costPerUnit),
    supplier: item.supplier,
    isActive: item.isActive,
    stockMovements: item.stockMovements.map((m) => ({
      id: m.id,
      type: m.type,
      quantity: Number(m.quantity),
      beforeQty: Number(m.beforeQty),
      afterQty: Number(m.afterQty),
      reference: m.reference,
      userName: m.user?.name ?? null,
      createdAt: m.createdAt,
    })),
    usedIn: [
      ...item.recipeIngredients.map((ri) => ({
        menuItemName: ri.recipe.menuItem.name,
        quantity: Number(ri.quantity),
        portions: ri.recipe.portions,
      })),
      ...(item.menuItems ?? []).map((m) => ({
        menuItemName: `${m.name} (Direct sale)`,
        quantity: Number(m.stockDeductionQty),
        portions: 1,
      })),
    ],
  });
}

// Handles both editing basic fields and a manual stock adjustment
// (pass `newQuantity` + `reason` to trigger an adjustment + audit trail).
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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

  if (body.newQuantity !== undefined) {
    const after =
      body.newQuantity === null || body.newQuantity === "" ? NaN : Number(body.newQuantity);
    if (!Number.isFinite(after) || after < 0) {
      return NextResponse.json(
        { error: "New stock quantity must be zero or greater." },
        { status: 400 }
      );
    }
    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : "Manual adjustment";

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ locked: string }>>`
        SELECT pg_advisory_xact_lock(hashtext('axis-hotel-inventory'))::text AS locked
      `;

      const item = await tx.inventoryItem.findUnique({ where: { id } });
      if (!item) return null;

      const before = Number(item.currentStock);
      const roundedAfter = Math.round(after * 100) / 100;
      const delta = Math.round((roundedAfter - before) * 100) / 100;

      await tx.inventoryItem.update({
        where: { id: item.id },
        data: { currentStock: roundedAfter },
      });
      const movement = await tx.stockMovement.create({
        data: {
          inventoryItemId: item.id,
          type: "ADJUSTMENT",
          quantity: delta,
          beforeQty: before,
          afterQty: roundedAfter,
          reference: reason,
          userId: auth.user.id,
        },
      });
      return movement;
    });

    if (!result) return NextResponse.json({ error: "Item not found." }, { status: 404 });
    return NextResponse.json({ ok: true, movement: result });
  }

  const item = await prisma.inventoryItem.findUnique({ where: { id } });
  if (!item) return NextResponse.json({ error: "Item not found." }, { status: 404 });

  const name =
    body.name === undefined ? undefined : typeof body.name === "string" ? body.name.trim() : "";
  const category =
    body.category === undefined
      ? undefined
      : typeof body.category === "string"
      ? body.category.trim()
      : "";
  if (body.name !== undefined && !name) {
    return NextResponse.json({ error: "Item name cannot be empty." }, { status: 400 });
  }
  if (body.category !== undefined && !category) {
    return NextResponse.json({ error: "Category cannot be empty." }, { status: 400 });
  }

  const reorderLevel = body.reorderLevel === undefined ? undefined : Number(body.reorderLevel);
  if (reorderLevel !== undefined && (!Number.isFinite(reorderLevel) || reorderLevel < 0)) {
    return NextResponse.json({ error: "Reorder level must be zero or greater." }, { status: 400 });
  }
  const costPerUnit = body.costPerUnit === undefined ? undefined : Number(body.costPerUnit);
  if (costPerUnit !== undefined && (!Number.isFinite(costPerUnit) || costPerUnit < 0)) {
    return NextResponse.json({ error: "Cost per unit must be zero or greater." }, { status: 400 });
  }

  const updated = await prisma.inventoryItem.update({
    where: { id: item.id },
    data: {
      name,
      category,
      reorderLevel,
      costPerUnit,
      supplier:
        body.supplier === undefined
          ? undefined
          : typeof body.supplier === "string"
          ? body.supplier.trim() || null
          : null,
      isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
    },
  });
  return NextResponse.json(updated);
}

// Delete or deactivate, depending on whether real history exists.
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  const item = await prisma.inventoryItem.findUnique({ where: { id } });
  if (!item) return NextResponse.json({ error: "Item not found." }, { status: 404 });

  const supportsDirectStock = await hasMenuItemStockColumns(prisma);
  const [purchaseCount, wastageCount, movementCount, recipeCount, menuItemCount] =
    await Promise.all([
      prisma.purchase.count({ where: { inventoryItemId: id } }),
      prisma.wastage.count({ where: { inventoryItemId: id } }),
      prisma.stockMovement.count({ where: { inventoryItemId: id } }),
      prisma.recipeIngredient.count({ where: { inventoryItemId: id } }),
      supportsDirectStock ? prisma.menuItem.count({ where: { inventoryItemId: id } }) : Promise.resolve(0),
    ]);

  const hasHistory =
    purchaseCount > 0 ||
    wastageCount > 0 ||
    movementCount > 0 ||
    recipeCount > 0 ||
    menuItemCount > 0;

  if (!hasHistory) {
    await prisma.inventoryItem.delete({ where: { id } });
    return NextResponse.json({ mode: "deleted" });
  }

  await prisma.inventoryItem.update({ where: { id }, data: { isActive: false } });
  return NextResponse.json({ mode: "deactivated" });
}
