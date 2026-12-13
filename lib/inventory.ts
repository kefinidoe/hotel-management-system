// Shared inventory logic used by both API routes and dashboard pages.
// Every InventoryItem is tracked internally in ONE base unit (g, ml, or pcs)
// so the recipe engine never has to guess at a conversion. These helpers
// only handle turning that base-unit number into something readable.

import { Prisma } from "@prisma/client";
import type { CartLine } from "@/lib/restaurant";

export type BaseUnit = "g" | "ml" | "pcs";
export type MenuItemTrackingType = "recipe" | "direct" | "untracked";

/** Human-friendly display of a base-unit quantity, e.g. 2000 "g" -> "2.0 kg". */
export function formatQty(quantity: number, unit: string): string {
  const n = Number(quantity);
  if (unit === "g") {
    return n >= 1000 ? `${(n / 1000).toFixed(2)} kg` : `${n.toFixed(0)} g`;
  }
  if (unit === "ml") {
    return n >= 1000 ? `${(n / 1000).toFixed(2)} L` : `${n.toFixed(0)} ml`;
  }
  return `${n.toFixed(n % 1 === 0 ? 0 : 2)} pcs`;
}

export type StockStatus = "OUT_OF_STOCK" | "CRITICAL" | "LOW_STOCK" | "IN_STOCK";

/** Critical = below half the reorder level; Low = at/below reorder level. */
export function getStockStatus(currentStock: number, reorderLevel: number): StockStatus {
  if (currentStock <= 0) return "OUT_OF_STOCK";
  if (reorderLevel > 0 && currentStock <= reorderLevel / 2) return "CRITICAL";
  if (reorderLevel > 0 && currentStock <= reorderLevel) return "LOW_STOCK";
  return "IN_STOCK";
}

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  OUT_OF_STOCK: "Out of Stock",
  CRITICAL: "Critical",
  LOW_STOCK: "Low Stock",
  IN_STOCK: "In Stock",
};

export const STOCK_STATUS_BADGE_CLASS: Record<StockStatus, string> = {
  OUT_OF_STOCK: "badge bg-text-primary/10 text-text-secondary",
  CRITICAL: "badge bg-danger/10 text-danger",
  LOW_STOCK: "badge bg-warning/10 text-warning",
  IN_STOCK: "badge bg-success/10 text-success",
};

export type IngredientLine = {
  inventoryItemId: string;
  name: string;
  unit: string;
  quantityPerBatch: number; // quantity required for `portions` portions
  currentStock: number;
};

/**
 * Recipe Availability Engine: given a recipe's ingredient list and the
 * portions that quantity list makes, work out how many whole portions can
 * currently be prepared, and which ingredient is the bottleneck.
 */
export function computeAvailablePortions(
  ingredients: IngredientLine[],
  portionsPerBatch: number
): { portions: number; limitingItem: string | null } {
  if (ingredients.length === 0) return { portions: 0, limitingItem: null };

  let minPortions = Infinity;
  let limitingItem: string | null = null;

  for (const ing of ingredients) {
    if (ing.quantityPerBatch <= 0) continue;
    const perPortion = ing.quantityPerBatch / portionsPerBatch;
    const possible = Math.floor(ing.currentStock / perPortion);
    if (possible < minPortions) {
      minPortions = possible;
      limitingItem = ing.name;
    }
  }

  if (!isFinite(minPortions)) return { portions: 0, limitingItem: null };
  return { portions: Math.max(0, minPortions), limitingItem };
}

/**
 * Direct-Stock Availability Engine: given a standalone item's current stock
 * and how many base units each sale deducts (default 1 pcs, or e.g. 300 ml),
 * compute how many whole units can be sold right now.
 */
export function computeDirectAvailableUnits(
  currentStock: number,
  deductionQty: number
): number {
  if (!Number.isFinite(deductionQty) || deductionQty <= 0) return 0;
  if (!Number.isFinite(currentStock) || currentStock <= 0) return 0;
  return Math.max(0, Math.floor((currentStock + 1e-9) / deductionQty));
}

export type MenuAvailabilityInput = {
  inventoryItemId?: string | null;
  stockDeductionQty?: Prisma.Decimal | number | null;
  inventoryItem?: {
    id: string;
    name: string;
    unit: string;
    currentStock: Prisma.Decimal | number;
    isActive?: boolean;
  } | null;
  recipe?: {
    portions: number;
    ingredients: {
      inventoryItemId: string;
      quantity: Prisma.Decimal | number;
      inventoryItem: {
        name: string;
        unit: string;
        currentStock: Prisma.Decimal | number;
      };
    }[];
  } | null;
};

export function computeMenuItemAvailability(item: MenuAvailabilityInput): {
  availablePortions: number | null;
  trackingType: MenuItemTrackingType;
  inventoryItemId: string | null;
  inventoryItemName: string | null;
  inventoryUnit: string | null;
  stockDeductionQty: number | null;
} {
  if (item.recipe) {
    const ingredients: IngredientLine[] = item.recipe.ingredients.map((ri) => ({
      inventoryItemId: ri.inventoryItemId,
      name: ri.inventoryItem.name,
      unit: ri.inventoryItem.unit,
      quantityPerBatch: Number(ri.quantity),
      currentStock: Number(ri.inventoryItem.currentStock),
    }));
    const { portions } = computeAvailablePortions(ingredients, item.recipe.portions);
    return {
      availablePortions: portions,
      trackingType: "recipe",
      inventoryItemId: null,
      inventoryItemName: null,
      inventoryUnit: null,
      stockDeductionQty: null,
    };
  }

  if (item.inventoryItem) {
    const deductionQty = Number(item.stockDeductionQty ?? 1);
    const active = item.inventoryItem.isActive !== false;
    const available = active
      ? computeDirectAvailableUnits(Number(item.inventoryItem.currentStock), deductionQty)
      : 0;

    return {
      availablePortions: available,
      trackingType: "direct",
      inventoryItemId: item.inventoryItem.id,
      inventoryItemName: item.inventoryItem.name,
      inventoryUnit: item.inventoryItem.unit,
      stockDeductionQty: Number.isFinite(deductionQty) && deductionQty > 0 ? deductionQty : 1,
    };
  }

  return {
    availablePortions: null,
    trackingType: "untracked",
    inventoryItemId: null,
    inventoryItemName: null,
    inventoryUnit: null,
    stockDeductionQty: null,
  };
}

export function isMissingMenuItemStockSchemaError(error: unknown): boolean {
  if (error && typeof error === "object" && "code" in error) {
    const code = String((error as { code?: unknown }).code ?? "");
    if (code === "P2021" || code === "P2022") return true;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes("inventoryitemid") ||
      msg.includes("stockdeductionqty") ||
      msg.includes("menuitem_inventoryitemid") ||
      (msg.includes("does not exist") && (msg.includes("menuitem") || msg.includes("column")))
    );
  }
  return false;
}

let cachedHasMenuItemStockColumns: boolean | null = null;

export function resetMenuItemStockSchemaCache(): void {
  cachedHasMenuItemStockColumns = null;
}

/**
 * Checks `information_schema.columns` safely (without ever throwing `42703` or
 * aborting a PostgreSQL transaction with `25P02`) to determine whether the
 * `MenuItem.inventoryItemId` migration has been applied to the database.
 */
export async function hasMenuItemStockColumns(db: {
  $queryRaw?: unknown;
}): Promise<boolean> {
  if (cachedHasMenuItemStockColumns === true) return true;
  if (typeof db.$queryRaw !== "function") {
    // Unit-test mock clients without `$queryRaw` use the modern query path
    // (and fall back cleanly via try/catch if the mock simulates P2022).
    return true;
  }

  try {
    const rows = await (
      db as {
        $queryRaw: <T = unknown>(
          strings: TemplateStringsArray,
          ...values: unknown[]
        ) => Promise<T>;
      }
    ).$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'MenuItem'
          AND column_name = 'inventoryItemId'
      ) AS "exists"
    `;
    const exists = Boolean(rows?.[0]?.exists);
    if (exists) cachedHasMenuItemStockColumns = true;
    return exists;
  } catch {
    return false;
  }
}

type TxClient = Prisma.TransactionClient;

type StockLinkedMenuItemRow = {
  id: string;
  name: string;
  inventoryItemId?: string | null;
  stockDeductionQty?: Prisma.Decimal | number | null;
  recipe: {
    portions: number;
    ingredients: {
      inventoryItemId: string;
      quantity: Prisma.Decimal | number;
    }[];
  } | null;
};

function roundStock2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Deducts inventory for every sold cart line:
 * - Recipe-based dishes deduct each ingredient scaled by `quantity / recipe.portions`.
 * - Standalone products (e.g. Soda, Del Monte) linked directly via
 *   `MenuItem.inventoryItemId` deduct `stockDeductionQty * quantity`.
 * - Untracked items (neither recipe nor direct inventory link) are skipped.
 *
 * Must be called INSIDE the same transaction as the folio/payment writes:
 * if stock is insufficient, this throws and the whole order rolls back
 * together — never a paid order with no stock deducted, or a deduction
 * with no matching sale.
 *
 * Crucially checks `hasMenuItemStockColumns` BEFORE issuing any `MenuItem` query
 * mentioning `inventoryItemId` so an unmigrated PostgreSQL database never hits
 * a `42703` error mid-transaction (which would trigger `25P02` on later queries).
 */
export async function deductOrderStock(
  tx: TxClient,
  lines: CartLine[],
  reference: string,
  userId: string,
  options?: { supportsDirectStock?: boolean }
): Promise<void> {
  const needed = new Map<string, number>(); // inventoryItemId -> base-unit quantity needed

  const menuItemIds = [
    ...new Set(lines.map((l) => l.menuItemId).filter((id): id is string => !!id)),
  ];
  if (menuItemIds.length === 0) return;

  const supportsDirectStock =
    options?.supportsDirectStock ?? (await hasMenuItemStockColumns(tx));

  let menuItems: StockLinkedMenuItemRow[];
  if (supportsDirectStock) {
    try {
      menuItems = await tx.menuItem.findMany({
        where: { id: { in: menuItemIds } },
        select: {
          id: true,
          name: true,
          inventoryItemId: true,
          stockDeductionQty: true,
          recipe: {
            select: {
              portions: true,
              ingredients: {
                select: {
                  inventoryItemId: true,
                  quantity: true,
                },
              },
            },
          },
        },
      });
    } catch (error) {
      if (!isMissingMenuItemStockSchemaError(error)) throw error;
      const recipes = await tx.recipe.findMany({
        where: { menuItemId: { in: menuItemIds } },
        include: { ingredients: true },
      });
      menuItems = recipes.map((r) => ({
        id: r.menuItemId,
        name: lines.find((l) => l.menuItemId === r.menuItemId)?.name ?? "Menu item",
        inventoryItemId: null,
        stockDeductionQty: 1,
        recipe: {
          portions: r.portions,
          ingredients: r.ingredients,
        },
      }));
    }
  } else {
    const recipes = await tx.recipe.findMany({
      where: { menuItemId: { in: menuItemIds } },
      include: { ingredients: true },
    });
    menuItems = recipes.map((r) => ({
      id: r.menuItemId,
      name: lines.find((l) => l.menuItemId === r.menuItemId)?.name ?? "Menu item",
      inventoryItemId: null,
      stockDeductionQty: 1,
      recipe: {
        portions: r.portions,
        ingredients: r.ingredients,
      },
    }));
  }

  const menuItemById = new Map(menuItems.map((m) => [m.id, m]));

  for (const line of lines) {
    if (!line.menuItemId) continue;
    const menuItem = menuItemById.get(line.menuItemId);
    if (!menuItem) continue;

    if (menuItem.recipe) {
      if (menuItem.recipe.portions <= 0) {
        throw new Error(`Recipe for "${menuItem.name}" has an invalid portion count.`);
      }
      for (const ing of menuItem.recipe.ingredients) {
        const qty = Number(ing.quantity);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const perPortion = qty / menuItem.recipe.portions;
        const total = perPortion * line.quantity;
        needed.set(ing.inventoryItemId, (needed.get(ing.inventoryItemId) ?? 0) + total);
      }
      continue;
    }

    if (menuItem.inventoryItemId) {
      const deductionQty = Number(menuItem.stockDeductionQty ?? 1);
      if (!Number.isFinite(deductionQty) || deductionQty <= 0) {
        throw new Error(
          `Invalid stock deduction quantity configured for "${menuItem.name}".`
        );
      }
      const total = deductionQty * line.quantity;
      needed.set(
        menuItem.inventoryItemId,
        (needed.get(menuItem.inventoryItemId) ?? 0) + total
      );
    }
  }

  if (needed.size === 0) return;

  if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
    await (
      tx as unknown as {
        $queryRaw: <T = unknown>(strings: TemplateStringsArray, ...values: unknown[]) => Promise<T>;
      }
    ).$queryRaw`SELECT pg_advisory_xact_lock(hashtext('axis-hotel-inventory'))::text AS locked`;
  }

  const items = await tx.inventoryItem.findMany({
    where: { id: { in: [...needed.keys()] } },
  });
  const itemById = new Map(items.map((i) => [i.id, i]));

  // Check everything first, before writing anything.
  for (const [itemId, rawQty] of needed) {
    const qty = roundStock2(rawQty);
    const item = itemById.get(itemId);
    if (!item) {
      throw new Error("An inventory item used by this order no longer exists.");
    }
    if (item.isActive === false) {
      throw new Error(`"${item.name}" is inactive in inventory and cannot be sold.`);
    }
    const current = Number(item.currentStock);
    if (current + 1e-9 < qty) {
      throw new Error(
        `Not enough "${item.name}" in stock to complete this order (need ${qty.toFixed(
          qty % 1 === 0 ? 0 : 2
        )} ${item.unit}, have ${current.toFixed(current % 1 === 0 ? 0 : 2)} ${item.unit}).`
      );
    }
  }

  // Now apply all deductions and log stock movements atomically.
  for (const [itemId, rawQty] of needed) {
    const qty = roundStock2(rawQty);
    const item = itemById.get(itemId)!;
    const before = Number(item.currentStock);
    const after = Math.max(0, roundStock2(before - qty));

    await tx.inventoryItem.update({
      where: { id: itemId },
      data: { currentStock: after },
    });
    await tx.stockMovement.create({
      data: {
        inventoryItemId: itemId,
        type: "MEAL_SALE",
        quantity: -qty,
        beforeQty: before,
        afterQty: after,
        reference,
        userId,
      },
    });
  }
}

export const deductRecipeStock = deductOrderStock;
