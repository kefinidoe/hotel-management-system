import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import {
  computeMenuItemAvailability,
  isMissingMenuItemStockSchemaError,
} from "@/lib/inventory";
import { sortMenuCategories } from "@/lib/menu-categories";

export async function GET() {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.RESTAURANT_POS);
  if (forbidden) return forbidden;

  try {
    const categories = await prisma.menuCategory.findMany({
      relationLoadStrategy: "join",
      select: {
        id: true,
        name: true,
        items: {
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            price: true,
            stockDeductionQty: true,
            inventoryItem: {
              select: {
                id: true,
                name: true,
                unit: true,
                currentStock: true,
                isActive: true,
              },
            },
            recipe: {
              select: {
                portions: true,
                ingredients: {
                  select: {
                    inventoryItemId: true,
                    quantity: true,
                    inventoryItem: {
                      select: { name: true, unit: true, currentStock: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    return NextResponse.json(
      sortMenuCategories(categories).map((c) => ({
        id: c.id,
        name: c.name,
        items: c.items.map((i) => ({
          id: i.id,
          name: i.name,
          price: Number(i.price),
          ...computeMenuItemAvailability(i),
        })),
      })),
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (!isMissingMenuItemStockSchemaError(error)) throw error;

    const categories = await prisma.menuCategory.findMany({
      relationLoadStrategy: "join",
      select: {
        id: true,
        name: true,
        items: {
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            price: true,
            recipe: {
              select: {
                portions: true,
                ingredients: {
                  select: {
                    inventoryItemId: true,
                    quantity: true,
                    inventoryItem: {
                      select: { name: true, unit: true, currentStock: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    return NextResponse.json(
      sortMenuCategories(categories).map((c) => ({
        id: c.id,
        name: c.name,
        items: c.items.map((i) => ({
          id: i.id,
          name: i.name,
          price: Number(i.price),
          ...computeMenuItemAvailability({ recipe: i.recipe }),
        })),
      })),
      { headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: Request) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  const body = await req.json();
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const price = Number(body.price);
  const categoryId = typeof body.categoryId === "string" ? body.categoryId : "";
  const rawInventoryItemId =
    typeof body.inventoryItemId === "string" ? body.inventoryItemId.trim() : "";
  const inventoryItemId = rawInventoryItemId || null;
  const rawDeductionQty = body.stockDeductionQty;
  const deductionQty =
    rawDeductionQty === undefined || rawDeductionQty === null || rawDeductionQty === ""
      ? 1
      : Number(rawDeductionQty);

  if (!name) return NextResponse.json({ error: "Item name is required." }, { status: 400 });
  if (!categoryId) return NextResponse.json({ error: "Choose a category." }, { status: 400 });
  if (!Number.isFinite(price) || price < 0) {
    return NextResponse.json({ error: "Enter a valid price." }, { status: 400 });
  }
  if (inventoryItemId && (!Number.isFinite(deductionQty) || deductionQty <= 0)) {
    return NextResponse.json(
      { error: "Stock deduction quantity must be greater than zero." },
      { status: 400 }
    );
  }

  if (inventoryItemId) {
    const inv = await prisma.inventoryItem.findFirst({
      where: { id: inventoryItemId, isActive: true },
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
    const item = await prisma.menuItem.create({
      data: {
        name,
        price,
        categoryId,
        inventoryItemId,
        stockDeductionQty: inventoryItemId ? deductionQty : 1,
      },
      select: { id: true },
    });
    return NextResponse.json({ id: item.id }, { status: 201 });
  } catch (error) {
    if (!isMissingMenuItemStockSchemaError(error)) {
      console.error("[POST /api/menu] create failed:", error);
      return NextResponse.json(
        { error: "Could not create menu item. Check category and fields." },
        { status: 400 }
      );
    }

    // Fallback when migration has not been applied yet:
    // Prisma ORM `menuItem.create` sends `@default(1)` for `stockDeductionQty`
    // in INSERT even when omitted from `data`, which still fails on unmigrated DBs.
    // Raw SQL inserts only pre-existing columns, and attaches a 1-portion recipe
    // when a direct stock item was selected.
    try {
      const createdId = randomUUID();
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          INSERT INTO "MenuItem" ("id", "categoryId", "name", "price", "isActive")
          VALUES (${createdId}, ${categoryId}, ${name}, CAST(${price.toFixed(2)} AS DECIMAL(10, 2)), true)
        `;
        if (inventoryItemId) {
          await tx.recipe.create({
            data: {
              menuItemId: createdId,
              portions: 1,
              ingredients: {
                create: [{ inventoryItemId, quantity: deductionQty }],
              },
            },
            select: { id: true },
          });
        }
      });
      return NextResponse.json({ id: createdId }, { status: 201 });
    } catch (fallbackError) {
      console.error("[POST /api/menu] fallback failed:", fallbackError);
      return NextResponse.json(
        { error: "Could not create menu item. Check category and fields." },
        { status: 400 }
      );
    }
  }
}
