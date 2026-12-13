import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  let body: {
    portions?: unknown;
    ingredients?: Array<{ inventoryItemId?: unknown; quantity?: unknown }>;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  let parsedPortions: number | undefined;
  if (body.portions !== undefined) {
    parsedPortions = Number(body.portions);
    if (!Number.isInteger(parsedPortions) || parsedPortions < 1) {
      return NextResponse.json(
        { error: "The portion count must be a whole number of at least 1." },
        { status: 400 }
      );
    }
  }

  let cleanIngredients: Array<{ inventoryItemId: string; quantity: number }> | undefined;
  if (body.ingredients !== undefined) {
    if (!Array.isArray(body.ingredients) || body.ingredients.length === 0) {
      return NextResponse.json(
        { error: "At least one ingredient is required." },
        { status: 400 }
      );
    }
    cleanIngredients = [];
    for (const ing of body.ingredients) {
      const inventoryItemId =
        typeof ing?.inventoryItemId === "string" ? ing.inventoryItemId.trim() : "";
      const quantity = Number(ing?.quantity);
      if (!inventoryItemId || !Number.isFinite(quantity) || quantity <= 0) {
        return NextResponse.json(
          { error: "Every ingredient needs a valid item and a quantity greater than zero." },
          { status: 400 }
        );
      }
      cleanIngredients.push({ inventoryItemId, quantity });
    }
  }

  const recipe = await prisma.recipe.findUnique({ where: { id } });
  if (!recipe) return NextResponse.json({ error: "Recipe not found." }, { status: 404 });

  try {
    const updated = await prisma.$transaction(async (tx) => {
      if (cleanIngredients) {
        await tx.recipeIngredient.deleteMany({ where: { recipeId: recipe.id } });
        await tx.recipeIngredient.createMany({
          data: cleanIngredients.map((i) => ({
            recipeId: recipe.id,
            inventoryItemId: i.inventoryItemId,
            quantity: i.quantity,
          })),
        });
      }

      return tx.recipe.update({
        where: { id: recipe.id },
        data: { portions: parsedPortions ?? undefined },
        include: { ingredients: true },
      });
    });

    return NextResponse.json(updated);
  } catch {
    return NextResponse.json(
      { error: "Could not update recipe. Check for duplicate or invalid ingredients." },
      { status: 400 }
    );
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.MANAGEMENT);
  if (forbidden) return forbidden;

  const recipe = await prisma.recipe.findUnique({ where: { id }, select: { id: true } });
  if (!recipe) return NextResponse.json({ error: "Recipe not found." }, { status: 404 });

  await prisma.recipe.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
