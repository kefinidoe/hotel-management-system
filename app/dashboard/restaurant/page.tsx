import { prisma } from "@/lib/prisma";
import {
  computeMenuItemAvailability,
  isMissingMenuItemStockSchemaError,
} from "@/lib/inventory";
import RestaurantClient from "@/components/restaurant/RestaurantClient";
import { requirePageRole } from "@/lib/page-auth";
import { hasRole, ROLE_GROUPS } from "@/lib/permissions";
import { sortMenuCategories } from "@/lib/menu-categories";
import { getRestaurantDashboardData } from "@/lib/restaurant-dashboard";

export const dynamic = "force-dynamic";

async function loadMenuCategories() {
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

    return sortMenuCategories(categories).map((c) => ({
      id: c.id,
      name: c.name,
      items: c.items.map((i) => ({
        id: i.id,
        name: i.name,
        price: Number(i.price),
        ...computeMenuItemAvailability(i),
      })),
    }));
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

    return sortMenuCategories(categories).map((c) => ({
      id: c.id,
      name: c.name,
      items: c.items.map((i) => ({
        id: i.id,
        name: i.name,
        price: Number(i.price),
        ...computeMenuItemAvailability({ recipe: i.recipe }),
      })),
    }));
  }
}

export default async function RestaurantPage() {
  const session = await requirePageRole(ROLE_GROUPS.RESTAURANT_POS);
  const canManageMenu = hasRole(session.user.role, ROLE_GROUPS.MANAGEMENT);

  const [menu, dashboardData, inventoryItems] = await Promise.all([
    loadMenuCategories(),
    getRestaurantDashboardData(),
    canManageMenu
      ? prisma.inventoryItem.findMany({
          where: { isActive: true },
          select: { id: true, name: true, category: true, unit: true, currentStock: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
  ]);

  const initialInventoryItems = inventoryItems.map((inv) => ({
    id: inv.id,
    name: inv.name,
    category: inv.category,
    unit: inv.unit,
    currentStock: Number(inv.currentStock),
  }));

  return (
    <RestaurantClient
      menu={menu}
      initialInventoryItems={initialInventoryItems}
      currentUserRole={session.user.role}
      initialFolios={dashboardData.folios}
      initialMethods={dashboardData.paymentMethods}
      initialActivity={dashboardData.activity}
      initialTodayTotal={dashboardData.todayTotal}
    />
  );
}
