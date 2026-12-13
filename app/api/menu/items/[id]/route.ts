import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole, ROLE_GROUPS } from "@/lib/authz";
import { hasMenuItemStockColumns } from "@/lib/inventory";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  const body = await req.json();
  const name =
    body.name === undefined
      ? undefined
      : typeof body.name === "string"
      ? body.name.trim()
      : "";
  const price = body.price === undefined ? undefined : Number(body.price);
  const categoryId =
    body.categoryId === undefined
      ? undefined
      : typeof body.categoryId === "string"
      ? body.categoryId.trim()
      : "";

  if (body.name !== undefined && !name) {
    return NextResponse.json({ error: "Item name is required." }, { status: 400 });
  }
  if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
    return NextResponse.json({ error: "Enter a valid non-negative price." }, { status: 400 });
  }
  if (body.categoryId !== undefined && !categoryId) {
    return NextResponse.json({ error: "Choose a valid category." }, { status: 400 });
  }

  const hasInventoryField = "inventoryItemId" in body;
  const hasDeductionQtyField = "stockDeductionQty" in body;
  const requestedInventoryId =
    body.inventoryItemId === null || body.inventoryItemId === ""
      ? null
      : typeof body.inventoryItemId === "string"
      ? body.inventoryItemId.trim() || null
      : undefined;

  if (hasInventoryField && requestedInventoryId === undefined) {
    return NextResponse.json({ error: "Invalid inventory item selection." }, { status: 400 });
  }

  const parsedDeductionQty =
    body.stockDeductionQty === undefined ||
    body.stockDeductionQty === null ||
    body.stockDeductionQty === ""
      ? undefined
      : Number(body.stockDeductionQty);

  if (
    parsedDeductionQty !== undefined &&
    (!Number.isFinite(parsedDeductionQty) || parsedDeductionQty <= 0)
  ) {
    return NextResponse.json(
      { error: "Stock deduction quantity must be greater than zero." },
      { status: 400 }
    );
  }

  const existing = await prisma.menuItem.findUnique({
    where: { id },
    select: {
      id: true,
      recipe: { select: { id: true, ingredients: { select: { id: true } } } },
    },
  });
  if (!existing) {
    return NextResponse.json({ error: "Menu item not found." }, { status: 404 });
  }

  const supportsDirectStock = await hasMenuItemStockColumns(prisma);
  if (requestedInventoryId && existing.recipe && (supportsDirectStock || existing.recipe.ingredients.length > 1)) {
    return NextResponse.json(
      {
        error:
          "This menu item already uses a recipe. Delete its recipe in Inventory -> Recipes before linking direct stock.",
      },
      { status: 409 }
    );
  }

  if (requestedInventoryId) {
    const inv = await prisma.inventoryItem.findFirst({
      where: { id: requestedInventoryId, isActive: true },
      select: { id: true },
    });
    if (!inv) {
      return NextResponse.json(
        { error: "Selected inventory item was not found or is inactive." },
        { status: 400 }
      );
    }
  }

  try {
    if (supportsDirectStock) {
      const updateData: {
        name?: string;
        price?: number;
        categoryId?: string;
        inventoryItemId?: string | null;
        stockDeductionQty?: number;
      } = {
        name,
        price,
        categoryId,
      };

      if (hasInventoryField) {
        updateData.inventoryItemId = requestedInventoryId ?? null;
        updateData.stockDeductionQty = requestedInventoryId
          ? parsedDeductionQty ?? 1
          : 1;
      } else if (hasDeductionQtyField && parsedDeductionQty !== undefined) {
        updateData.stockDeductionQty = parsedDeductionQty;
      }

      const item = await prisma.menuItem.update({
        where: { id },
        data: updateData,
        select: { id: true },
      });
      return NextResponse.json({ id: item.id });
    }

    const item = await prisma.$transaction(async (tx) => {
      const updated =
        name !== undefined || price !== undefined || categoryId !== undefined
          ? await tx.menuItem.update({
              where: { id },
              data: { name, price, categoryId },
              select: { id: true },
            })
          : { id };

      if (hasInventoryField) {
        if (requestedInventoryId) {
          const qty = parsedDeductionQty ?? 1;
          await tx.recipe.upsert({
            where: { menuItemId: id },
            create: {
              menuItemId: id,
              portions: 1,
              ingredients: {
                create: [{ inventoryItemId: requestedInventoryId, quantity: qty }],
              },
            },
            update: {
              portions: 1,
              ingredients: {
                deleteMany: {},
                create: [{ inventoryItemId: requestedInventoryId, quantity: qty }],
              },
            },
            select: { id: true },
          });
        } else if (existing.recipe && existing.recipe.ingredients.length <= 1) {
          await tx.recipe.delete({ where: { id: existing.recipe.id } });
        }
      } else if (hasDeductionQtyField && parsedDeductionQty !== undefined && existing.recipe && existing.recipe.ingredients.length === 1) {
        await tx.recipeIngredient.update({
          where: { id: existing.recipe.ingredients[0].id },
          data: { quantity: parsedDeductionQty },
        });
      }

      return updated;
    });

    return NextResponse.json({ id: item.id });
  } catch (error) {
    console.error("[PUT /api/menu/items/[id]] failed:", error);
    return NextResponse.json({ error: "Could not update menu item." }, { status: 400 });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const forbidden = requireRole(session, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  await prisma.menuItem.update({
    where: { id },
    data: { isActive: false },
    select: { id: true },
  });
  return NextResponse.json({ ok: true });
}
