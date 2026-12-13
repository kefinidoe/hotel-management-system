import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { getStockStatus } from "@/lib/inventory";

export async function GET(req: Request) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  const { searchParams } = new URL(req.url);
  const includeInactive = searchParams.get("includeInactive") === "true";

  const items = await prisma.inventoryItem.findMany({
    where: includeInactive ? undefined : { isActive: true },
    orderBy: { name: "asc" },
  });

  return NextResponse.json(
    items.map((i) => {
      const currentStock = Number(i.currentStock);
      const reorderLevel = Number(i.reorderLevel);
      const costPerUnit = Number(i.costPerUnit);
      return {
        id: i.id,
        sku: i.sku,
        name: i.name,
        category: i.category,
        unit: i.unit,
        currentStock,
        reorderLevel,
        costPerUnit,
        supplier: i.supplier,
        isActive: i.isActive,
        stockValue: Math.round(currentStock * costPerUnit),
        status: getStockStatus(currentStock, reorderLevel),
      };
    })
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

  const sku = typeof body.sku === "string" ? body.sku.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const category = typeof body.category === "string" ? body.category.trim() : "";
  const unit = typeof body.unit === "string" ? body.unit.trim() : "";
  const supplier = typeof body.supplier === "string" ? body.supplier.trim() : "";

  if (!sku || !name || !category || !unit) {
    return NextResponse.json(
      { error: "SKU, name, category, and unit are required." },
      { status: 400 }
    );
  }
  if (!["g", "ml", "pcs"].includes(unit)) {
    return NextResponse.json({ error: "Unit must be g, ml, or pcs." }, { status: 400 });
  }

  const opening =
    body.currentStock === undefined || body.currentStock === null || body.currentStock === ""
      ? 0
      : Number(body.currentStock);
  const parsedReorder =
    body.reorderLevel === undefined || body.reorderLevel === null || body.reorderLevel === ""
      ? 0
      : Number(body.reorderLevel);
  const parsedCost =
    body.costPerUnit === undefined || body.costPerUnit === null || body.costPerUnit === ""
      ? 0
      : Number(body.costPerUnit);

  if (
    !Number.isFinite(opening) ||
    opening < 0 ||
    !Number.isFinite(parsedReorder) ||
    parsedReorder < 0 ||
    !Number.isFinite(parsedCost) ||
    parsedCost < 0
  ) {
    return NextResponse.json(
      { error: "Opening stock, reorder level, and unit cost must be non-negative numbers." },
      { status: 400 }
    );
  }

  try {
    const item = await prisma.$transaction(async (tx) => {
      const created = await tx.inventoryItem.create({
        data: {
          sku,
          name,
          category,
          unit,
          currentStock: opening,
          reorderLevel: parsedReorder,
          costPerUnit: parsedCost,
          supplier: supplier || null,
        },
      });

      if (opening > 0) {
        await tx.stockMovement.create({
          data: {
            inventoryItemId: created.id,
            type: "OPENING_BALANCE",
            quantity: opening,
            beforeQty: 0,
            afterQty: opening,
            reference: "Item created",
            userId: auth.user.id,
          },
        });
      }

      return created;
    });

    return NextResponse.json(item, { status: 201 });
  } catch {
    return NextResponse.json({ error: "An item with that SKU already exists." }, { status: 400 });
  }
}
