import { describe, it, expect, vi } from "vitest";
import {
  computeDirectAvailableUnits,
  computeMenuItemAvailability,
  deductOrderStock,
  isMissingMenuItemStockSchemaError,
  hasMenuItemStockColumns,
  resetMenuItemStockSchemaCache,
} from "../../lib/inventory";

describe("computeDirectAvailableUnits", () => {
  it("computes whole sellable units for standalone products like Soda or Del Monte", () => {
    expect(computeDirectAvailableUnits(24, 1)).toBe(24);
    expect(computeDirectAvailableUnits(1000, 300)).toBe(3);
  });

  it("handles floating-point fractions cleanly without under-counting", () => {
    expect(computeDirectAvailableUnits(0.3, 0.1)).toBe(3);
  });

  it("returns 0 when stock is empty, negative, or deduction quantity is invalid", () => {
    expect(computeDirectAvailableUnits(0, 1)).toBe(0);
    expect(computeDirectAvailableUnits(-5, 1)).toBe(0);
    expect(computeDirectAvailableUnits(10, 0)).toBe(0);
    expect(computeDirectAvailableUnits(10, -2)).toBe(0);
  });
});

describe("computeMenuItemAvailability", () => {
  it("returns direct tracking details for standalone products linked to inventory", () => {
    const res = computeMenuItemAvailability({
      stockDeductionQty: 1,
      inventoryItem: {
        id: "inv-delmonte",
        name: "Del Monte Juice",
        unit: "pcs",
        currentStock: 18,
        isActive: true,
      },
      recipe: null,
    });

    expect(res).toEqual({
      availablePortions: 18,
      trackingType: "direct",
      inventoryItemId: "inv-delmonte",
      inventoryItemName: "Del Monte Juice",
      inventoryUnit: "pcs",
      stockDeductionQty: 1,
    });
  });

  it("marks directly linked item as 0 available if inventory item is inactive", () => {
    const res = computeMenuItemAvailability({
      stockDeductionQty: 1,
      inventoryItem: {
        id: "inv-soda",
        name: "Soda",
        unit: "pcs",
        currentStock: 12,
        isActive: false,
      },
      recipe: null,
    });

    expect(res.availablePortions).toBe(0);
    expect(res.trackingType).toBe("direct");
  });

  it("returns recipe tracking for recipe-based dishes", () => {
    const res = computeMenuItemAvailability({
      recipe: {
        portions: 4,
        ingredients: [
          {
            inventoryItemId: "inv-beef",
            quantity: 800,
            inventoryItem: { name: "Beef", unit: "g", currentStock: 2000 },
          },
        ],
      },
    });

    expect(res.availablePortions).toBe(10);
    expect(res.trackingType).toBe("recipe");
  });

  it("returns untracked with null availability when neither recipe nor direct link exists", () => {
    const res = computeMenuItemAvailability({});
    expect(res.availablePortions).toBeNull();
    expect(res.trackingType).toBe("untracked");
  });
});

function makeMockTx(opts: {
  menuItems: any[];
  inventoryItems: any[];
  throwMissingColumnOnMenuFind?: boolean;
  recipesFallback?: any[];
}) {
  const updates: Array<{ id: string; currentStock: number }> = [];
  const movements: any[] = [];
  const stockById = new Map(opts.inventoryItems.map((i) => [i.id, { ...i }]));

  const tx: any = {
    menuItem: {
      findMany: vi.fn(async () => {
        if (opts.throwMissingColumnOnMenuFind) {
          throw new Error('The column `MenuItem.inventoryItemId` does not exist');
        }
        return opts.menuItems;
      }),
    },
    recipe: {
      findMany: vi.fn(async () => opts.recipesFallback ?? []),
    },
    inventoryItem: {
      findMany: vi.fn(async ({ where }: any) => {
        const ids: string[] = where?.id?.in ?? [];
        return ids.map((id) => stockById.get(id)).filter(Boolean);
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const item = stockById.get(where.id);
        item.currentStock = data.currentStock;
        updates.push({ id: where.id, currentStock: data.currentStock });
        return item;
      }),
    },
    stockMovement: {
      create: vi.fn(async ({ data }: any) => {
        movements.push(data);
        return data;
      }),
    },
  };

  return { tx, updates, movements, stockById };
}

describe("deductOrderStock", () => {
  it("deducts standalone directly-linked products (e.g. Soda and Del Monte) and logs MEAL_SALE movements", async () => {
    const { tx, updates, movements } = makeMockTx({
      menuItems: [
        {
          id: "menu-soda",
          name: "Soda",
          inventoryItemId: "inv-soda",
          stockDeductionQty: 1,
          recipe: null,
        },
        {
          id: "menu-delmonte",
          name: "Del Monte",
          inventoryItemId: "inv-delmonte",
          stockDeductionQty: 1,
          recipe: null,
        },
      ],
      inventoryItems: [
        { id: "inv-soda", name: "Soda", unit: "pcs", currentStock: 20, isActive: true },
        { id: "inv-delmonte", name: "Del Monte", unit: "pcs", currentStock: 10, isActive: true },
      ],
    });

    await deductOrderStock(
      tx,
      [
        { menuItemId: "menu-soda", name: "Soda", unitPrice: 150, quantity: 3 },
        { menuItemId: "menu-delmonte", name: "Del Monte", unitPrice: 250, quantity: 2 },
      ],
      "Sold to Walk-in Guest",
      "user-1"
    );

    expect(updates).toEqual([
      { id: "inv-soda", currentStock: 17 },
      { id: "inv-delmonte", currentStock: 8 },
    ]);
    expect(movements).toEqual([
      {
        inventoryItemId: "inv-soda",
        type: "MEAL_SALE",
        quantity: -3,
        beforeQty: 20,
        afterQty: 17,
        reference: "Sold to Walk-in Guest",
        userId: "user-1",
      },
      {
        inventoryItemId: "inv-delmonte",
        type: "MEAL_SALE",
        quantity: -2,
        beforeQty: 10,
        afterQty: 8,
        reference: "Sold to Walk-in Guest",
        userId: "user-1",
      },
    ]);
  });

  it("deducts both recipe-based dishes and standalone drinks in the same order", async () => {
    const { tx, updates } = makeMockTx({
      menuItems: [
        {
          id: "menu-stew",
          name: "Beef Stew",
          inventoryItemId: null,
          stockDeductionQty: 1,
          recipe: {
            portions: 2,
            ingredients: [{ inventoryItemId: "inv-beef", quantity: 500 }],
          },
        },
        {
          id: "menu-soda",
          name: "Soda",
          inventoryItemId: "inv-soda",
          stockDeductionQty: 1,
          recipe: null,
        },
      ],
      inventoryItems: [
        { id: "inv-beef", name: "Beef", unit: "g", currentStock: 1000, isActive: true },
        { id: "inv-soda", name: "Soda", unit: "pcs", currentStock: 5, isActive: true },
      ],
    });

    await deductOrderStock(
      tx,
      [
        { menuItemId: "menu-stew", name: "Beef Stew", unitPrice: 700, quantity: 1 },
        { menuItemId: "menu-soda", name: "Soda", unitPrice: 150, quantity: 2 },
      ],
      "Charged to Jane Doe",
      "user-2"
    );

    expect(updates).toEqual([
      { id: "inv-beef", currentStock: 750 },
      { id: "inv-soda", currentStock: 3 },
    ]);
  });

  it("aggregates shared inventory across lines and aborts before any writes when stock is short", async () => {
    const { tx, updates, movements } = makeMockTx({
      menuItems: [
        {
          id: "menu-juice-glass",
          name: "Juice Glass",
          inventoryItemId: "inv-juice",
          stockDeductionQty: 300,
          recipe: null,
        },
        {
          id: "menu-juice-pitcher",
          name: "Juice Pitcher",
          inventoryItemId: "inv-juice",
          stockDeductionQty: 600,
          recipe: null,
        },
      ],
      inventoryItems: [
        { id: "inv-juice", name: "Mango Juice", unit: "ml", currentStock: 800, isActive: true },
      ],
    });

    await expect(
      deductOrderStock(
        tx,
        [
          { menuItemId: "menu-juice-glass", name: "Juice Glass", unitPrice: 200, quantity: 1 },
          { menuItemId: "menu-juice-pitcher", name: "Juice Pitcher", unitPrice: 400, quantity: 1 },
        ],
        "Sold to Walk-in Guest",
        "user-1"
      )
    ).rejects.toThrow(/Not enough "Mango Juice" in stock/);

    expect(updates).toHaveLength(0);
    expect(movements).toHaveLength(0);
  });

  it("falls back cleanly to recipe-based deduction when MenuItem stock columns are not migrated yet", async () => {
    const { tx, updates } = makeMockTx({
      menuItems: [],
      throwMissingColumnOnMenuFind: true,
      recipesFallback: [
        {
          menuItemId: "menu-stew",
          portions: 1,
          ingredients: [{ inventoryItemId: "inv-beef", quantity: 200 }],
        },
      ],
      inventoryItems: [
        { id: "inv-beef", name: "Beef", unit: "g", currentStock: 1000, isActive: true },
      ],
    });

    await deductOrderStock(
      tx,
      [{ menuItemId: "menu-stew", name: "Beef Stew", unitPrice: 700, quantity: 2 }],
      "Sold to Walk-in Guest",
      "user-1"
    );

    expect(updates).toEqual([{ id: "inv-beef", currentStock: 600 }]);
  });
});


describe("isMissingMenuItemStockSchemaError", () => {
  it("recognizes Prisma P2022/P2021 codes and Postgres 42703 column-missing messages", () => {
    expect(isMissingMenuItemStockSchemaError({ code: "P2022" })).toBe(true);
    expect(isMissingMenuItemStockSchemaError({ code: "P2021" })).toBe(true);
    expect(
      isMissingMenuItemStockSchemaError(
        new Error("The column `(not available)` does not exist in the current database.")
      )
    ).toBe(true);
    expect(
      isMissingMenuItemStockSchemaError(
        new Error("column \"stockDeductionQty\" of relation \"MenuItem\" does not exist")
      )
    ).toBe(true);
    expect(isMissingMenuItemStockSchemaError({ code: "P2003" })).toBe(false);
  });
});


describe("hasMenuItemStockColumns", () => {
  it("detects unmigrated vs migrated schema safely via information_schema without aborting transactions", async () => {
    resetMenuItemStockSchemaCache();
    const unmigratedDb = {
      $queryRaw: vi.fn(async () => [{ exists: false }]),
    };
    expect(await hasMenuItemStockColumns(unmigratedDb)).toBe(false);
    // Should re-check while false so a live migration is picked up without restart
    expect(await hasMenuItemStockColumns(unmigratedDb)).toBe(false);
    expect(unmigratedDb.$queryRaw).toHaveBeenCalledTimes(2);

    const migratedDb = {
      $queryRaw: vi.fn(async () => [{ exists: true }]),
    };
    expect(await hasMenuItemStockColumns(migratedDb)).toBe(true);
    // Cached once true
    expect(await hasMenuItemStockColumns(migratedDb)).toBe(true);
    expect(migratedDb.$queryRaw).toHaveBeenCalledTimes(1);
    resetMenuItemStockSchemaCache();
  });

  it("skips tx.menuItem.findMany completely in deductOrderStock when column does not exist yet (prevents Postgres 25P02)", async () => {
    resetMenuItemStockSchemaCache();
    const { tx, updates } = makeMockTx({
      menuItems: [],
      recipesFallback: [
        {
          menuItemId: "menu-delmonte",
          portions: 1,
          ingredients: [{ inventoryItemId: "inv-delmonte", quantity: 300 }],
        },
      ],
      inventoryItems: [
        { id: "inv-delmonte", name: "DEL MONTE", unit: "ml", currentStock: 10000, isActive: true },
      ],
    });
    tx.$queryRaw = vi.fn(async () => [{ exists: false }]);

    await deductOrderStock(
      tx,
      [{ menuItemId: "menu-delmonte", name: "Del Monte", unitPrice: 500, quantity: 2 }],
      "Sold to Walk-in Guest",
      "user-1"
    );

    expect(tx.menuItem.findMany).not.toHaveBeenCalled();
    expect(tx.recipe.findMany).toHaveBeenCalledTimes(1);
    expect(updates).toEqual([{ id: "inv-delmonte", currentStock: 9400 }]);
  });
});
