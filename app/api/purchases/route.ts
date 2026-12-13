import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { roundMoney } from "@/lib/billing";

class PurchaseError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export async function GET() {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  const purchases = await prisma.purchase.findMany({
    include: { inventoryItem: true, createdBy: true },
    orderBy: { purchaseDate: "desc" },
    take: 100,
  });

  return NextResponse.json(
    purchases.map((p) => ({
      id: p.id,
      itemName: p.inventoryItem.name,
      unit: p.inventoryItem.unit,
      supplier: p.supplier,
      invoiceNumber: p.invoiceNumber,
      quantity: Number(p.quantity),
      unitCost: Number(p.unitCost),
      totalCost: Number(p.totalCost),
      purchaseDate: p.purchaseDate,
      createdByName: p.createdBy.name,
    }))
  );
}

// Recording a purchase increases stock and logs a StockMovement, atomically.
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
  const supplier = typeof body.supplier === "string" ? body.supplier.trim() : "";
  const invoiceNumber =
    typeof body.invoiceNumber === "string" ? body.invoiceNumber.trim() : "";
  const quantity = Number(body.quantity);
  const unitCost =
    body.unitCost === undefined || body.unitCost === null || body.unitCost === ""
      ? NaN
      : Number(body.unitCost);

  if (
    !inventoryItemId ||
    !supplier ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    !Number.isFinite(unitCost) ||
    unitCost < 0
  ) {
    return NextResponse.json(
      { error: "Item, supplier, positive quantity, and valid non-negative unit cost are required." },
      { status: 400 }
    );
  }

  let parsedPurchaseDate = new Date();
  if (body.purchaseDate !== undefined && body.purchaseDate !== null && body.purchaseDate !== "") {
    parsedPurchaseDate = new Date(String(body.purchaseDate));
    if (!Number.isFinite(parsedPurchaseDate.getTime())) {
      return NextResponse.json({ error: "Invalid purchase date." }, { status: 400 });
    }
  }

  const totalCost = roundMoney(quantity * unitCost);

  try {
    const purchase = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ locked: string }>>`
        SELECT pg_advisory_xact_lock(hashtext('axis-hotel-inventory'))::text AS locked
      `;

      const item = await tx.inventoryItem.findUnique({ where: { id: inventoryItemId } });
      if (!item) throw new PurchaseError("Inventory item not found.", 404);
      if (!item.isActive) {
        throw new PurchaseError("This inventory item is inactive and cannot receive stock.", 400);
      }

      const before = Number(item.currentStock);
      const after = Math.round((before + quantity) * 100) / 100;

      const created = await tx.purchase.create({
        data: {
          inventoryItemId,
          supplier,
          invoiceNumber: invoiceNumber || null,
          quantity,
          unitCost,
          totalCost,
          purchaseDate: parsedPurchaseDate,
          createdById: auth.user.id,
        },
      });

      await tx.inventoryItem.update({
        where: { id: inventoryItemId },
        data: { currentStock: after, costPerUnit: unitCost },
      });

      await tx.stockMovement.create({
        data: {
          inventoryItemId,
          type: "PURCHASE",
          quantity,
          beforeQty: before,
          afterQty: after,
          reference: invoiceNumber ? `Invoice ${invoiceNumber}` : `Purchase from ${supplier}`,
          userId: auth.user.id,
        },
      });

      return created;
    });

    return NextResponse.json(purchase, { status: 201 });
  } catch (error) {
    if (error instanceof PurchaseError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Could not record purchase." }, { status: 500 });
  }
}
