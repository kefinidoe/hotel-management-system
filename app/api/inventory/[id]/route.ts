import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { isMissingMenuItemStockSchemaError } from "@/lib/inventory";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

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

  try {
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
  } catch (error) {
    if (!isMissingMenuItemStockSchemaError(error)) throw error;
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

  const body = await req.json();
  const item = await prisma.inventoryItem.findUnique({ where: { id } });
  if (!item) return NextResponse.json({ error: "Item not found." }, { status: 404 });

  if (body.newQuantity !== undefined) {
    const before = Number(item.currentStock);
    const after = Number(body.newQuantity);
    const delta = after - before;

    const [, movement] = await prisma.$transaction([
      prisma.inventoryItem.update({ where: { id: item.id }, data: { currentStock: after } }),
      prisma.stockMovement.create({
        data: {
          inventoryItemId: item.id,
          type: "ADJUSTMENT",
          quantity: delta,
          beforeQty: before,
          afterQty: after,
          reference: body.reason || "Manual adjustment",
          userId: auth.user.id,
        },
      }),
    ]);
    return NextResponse.json({ ok: true, movement });
  }

  const updated = await prisma.inventoryItem.update({
    where: { id: item.id },
    data: {
      name: body.name ?? undefined,
      category: body.category ?? undefined,
      reorderLevel: body.reorderLevel ?? undefined,
      costPerUnit: body.costPerUnit ?? undefined,
      supplier: body.supplier ?? undefined,
      isActive: body.isActive ?? undefined,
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

  const [purchaseCount, wastageCount, movementCount, recipeCount, menuItemCount] =
    await Promise.all([
      prisma.purchase.count({ where: { inventoryItemId: id } }),
      prisma.wastage.count({ where: { inventoryItemId: id } }),
      prisma.stockMovement.count({ where: { inventoryItemId: id } }),
      prisma.recipeIngredient.count({ where: { inventoryItemId: id } }),
      prisma.menuItem
        .count({ where: { inventoryItemId: id } })
        .catch((error) => {
          if (isMissingMenuItemStockSchemaError(error)) return 0;
          throw error;
        }),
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
