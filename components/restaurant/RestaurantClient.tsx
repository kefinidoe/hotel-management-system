"use client";

import { useCallback, useMemo, useState } from "react";
import {
  Minus,
  Plus,
  Trash2,
  ShoppingCart,
  UtensilsCrossed,
  Settings2,
  X,
  Pencil,
  Link2,
} from "lucide-react";
import type { RoleName } from "@prisma/client";
import clsx from "clsx";
import { hasRole, ROLE_GROUPS } from "@/lib/permissions";
import { isRequiredMenuCategory } from "@/lib/menu-categories";
import type { MenuItemTrackingType } from "@/lib/inventory";
import { HOTEL_TIMEZONE } from "@/lib/dates";

type MenuItem = {
  id: string;
  name: string;
  price: number;
  availablePortions: number | null;
  trackingType: MenuItemTrackingType;
  inventoryItemId: string | null;
  inventoryItemName: string | null;
  inventoryUnit: string | null;
  stockDeductionQty: number | null;
};

type Category = { id: string; name: string; items: MenuItem[] };
type InventoryOption = {
  id: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
};
type OrderLine = { menuItemId: string; name: string; unitPrice: number; quantity: number };
type PaymentMethod = { id: string; name: string };
type OpenFolio = { id: string; label: string };
type ActivityItem = {
  id: string;
  description: string;
  total: number;
  guestName: string;
  roomNumber: string | null;
  settled: boolean;
  createdAt: string;
};

const money = (n: number) => `KSh ${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

function formatStockQty(quantity: number, unit: string): string {
  const n = Number(quantity);
  if (unit === "g") {
    return n >= 1000 ? `${(n / 1000).toFixed(2)} kg` : `${n.toFixed(0)} g`;
  }
  if (unit === "ml") {
    return n >= 1000 ? `${(n / 1000).toFixed(2)} L` : `${n.toFixed(0)} ml`;
  }
  return `${n.toFixed(n % 1 === 0 ? 0 : 2)} pcs`;
}

function inputClass() {
  return "w-full rounded-xl border border-border bg-surface px-4 py-3 text-sm shadow-sm transition-all placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500";
}

function compactInputClass() {
  return "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm shadow-sm transition-all placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500";
}

export default function RestaurantClient({
  menu: initialMenu,
  initialInventoryItems = [],
  currentUserRole,
  initialFolios,
  initialMethods,
  initialActivity,
  initialTodayTotal,
}: {
  menu: Category[];
  initialInventoryItems?: InventoryOption[];
  currentUserRole: RoleName;
  initialFolios: OpenFolio[];
  initialMethods: PaymentMethod[];
  initialActivity: ActivityItem[];
  initialTodayTotal: number;
}) {
  const canManageMenu = hasRole(currentUserRole, ROLE_GROUPS.MANAGEMENT);
  const [menu, setMenu] = useState<Category[]>(initialMenu);
  const [inventoryOptions, setInventoryOptions] =
    useState<InventoryOption[]>(initialInventoryItems);
  const [activeCategory, setActiveCategory] = useState(initialMenu[0]?.id ?? "");
  const [order, setOrder] = useState<OrderLine[]>([]);
  const [mode, setMode] = useState<"ROOM" | "PAY">("ROOM");
  const [tableNumber, setTableNumber] = useState("");

  const [folios, setFolios] = useState<OpenFolio[]>(initialFolios);
  const [folioId, setFolioId] = useState(initialFolios[0]?.id ?? "");
  const [methods] = useState<PaymentMethod[]>(initialMethods);
  const [methodId, setMethodId] = useState(initialMethods[0]?.id ?? "");
  const [customerName, setCustomerName] = useState("");
  const [reference, setReference] = useState("");

  const [activity, setActivity] = useState<ActivityItem[]>(initialActivity);
  const [todayTotal, setTodayTotal] = useState(initialTodayTotal);
  const [manageOpen, setManageOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const menuItemMap = useMemo(() => {
    const map = new Map<string, MenuItem>();
    for (const cat of menu) {
      for (const item of cat.items) {
        map.set(item.id, item);
      }
    }
    return map;
  }, [menu]);

  const loadMenu = useCallback(async () => {
    const res = await fetch("/api/menu", { cache: "no-store" });
    if (res.ok) {
      const data: Category[] = await res.json();
      setMenu(data);
      setActiveCategory((current) =>
        data.some((c) => c.id === current) ? current : data[0]?.id ?? ""
      );
    }
    if (canManageMenu) {
      const invRes = await fetch("/api/inventory", { cache: "no-store" });
      if (invRes.ok) {
        const invData: InventoryOption[] = await invRes.json();
        setInventoryOptions(invData);
      }
    }
  }, [canManageMenu]);

  const loadActivity = useCallback(async () => {
    const res = await fetch("/api/restaurant/activity", { cache: "no-store" });
    const data = await res.json();
    setActivity(data.items ?? []);
    setTodayTotal(data.todayTotal ?? 0);
  }, []);

  const loadFolios = useCallback(async () => {
    const res = await fetch("/api/restaurant/open-folios", { cache: "no-store" });
    const data: OpenFolio[] = await res.json();
    setFolios(data);
    setFolioId((current) => current || data[0]?.id || "");
  }, []);

  const subtotal = order.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const total = subtotal;

  function addItem(item: MenuItem) {
    setSuccess(null);
    const existingQty = order.find((l) => l.menuItemId === item.id)?.quantity ?? 0;
    if (item.availablePortions !== null && existingQty + 1 > item.availablePortions) {
      setError(`Only ${item.availablePortions} left in stock for ${item.name}.`);
      return;
    }

    setError(null);
    setOrder((prev) => {
      const found = prev.find((l) => l.menuItemId === item.id);
      if (found) {
        return prev.map((l) =>
          l.menuItemId === item.id ? { ...l, quantity: l.quantity + 1 } : l
        );
      }
      return [...prev, { menuItemId: item.id, name: item.name, unitPrice: item.price, quantity: 1 }];
    });
  }

  function changeQty(menuItemId: string, delta: number) {
    if (delta > 0) {
      const menuItem = menuItemMap.get(menuItemId);
      const existingQty = order.find((l) => l.menuItemId === menuItemId)?.quantity ?? 0;
      if (
        menuItem &&
        menuItem.availablePortions !== null &&
        existingQty + delta > menuItem.availablePortions
      ) {
        setError(`Only ${menuItem.availablePortions} left in stock for ${menuItem.name}.`);
        return;
      }
    }

    setError(null);
    setOrder((prev) =>
      prev
        .map((l) => (l.menuItemId === menuItemId ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0)
    );
  }

  function clearOrder() {
    setOrder([]);
    setTableNumber("");
    setReference("");
    setCustomerName("");
  }

  async function submit() {
    if (order.length === 0) {
      setError("Add at least one item to the order.");
      return;
    }
    setLoading(true);
    setError(null);
    setSuccess(null);

    const endpoint =
      mode === "ROOM" ? "/api/restaurant/charge-to-room" : "/api/restaurant/pay-now";
    const payload =
      mode === "ROOM"
        ? { items: order, folioId, tableNumber }
        : { items: order, paymentMethodId: methodId, customerName, reference, tableNumber };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    setLoading(false);

    if (!res.ok) {
      setError(data.error || "Could not complete the order.");
      loadMenu();
      return;
    }

    setSuccess(
      mode === "ROOM"
        ? `${money(data.total)} charged to ${data.guestName}'s folio.`
        : `${money(data.total)} received from ${data.guestName} via ${data.method}.`
    );
    clearOrder();
    loadActivity();
    loadFolios();
    loadMenu();
  }

  const items = menu.find((c) => c.id === activeCategory)?.items ?? [];

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-7">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Restaurant POS</h1>
          <p className="text-text-secondary text-sm mt-1 tabular-nums">
            {money(todayTotal)} sold today. Build an order, then charge it to a room or take
            payment at the counter.
          </p>
        </div>
        {canManageMenu && (
          <button
            onClick={() => setManageOpen(true)}
            className="btn-secondary rounded-xl shadow-sm hover:bg-navy-50 hover:border-navy-200 hover:text-navy-700 hover:shadow-md transition-all"
          >
            <Settings2 size={16} /> Manage Menu
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 items-start">
        <div>
          <div className="flex flex-wrap gap-2 mb-5 p-1.5 rounded-2xl border border-border bg-surface/80 shadow-sm">
            {menu.map((c) => (
              <button
                key={c.id}
                onClick={() => setActiveCategory(c.id)}
                className={clsx(
                  "rounded-xl px-5 py-2.5 text-sm font-semibold border transition-all duration-200",
                  activeCategory === c.id
                    ? "bg-navy-500 border-navy-500 text-white shadow-md"
                    : "bg-transparent border-transparent text-text-secondary hover:bg-teal-50 hover:border-teal-200 hover:text-teal-700"
                )}
              >
                {c.name}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {items.map((item) => {
              const soldOut = item.availablePortions !== null && item.availablePortions <= 0;
              const lowStock =
                item.availablePortions !== null &&
                item.availablePortions > 0 &&
                item.availablePortions <= 3;

              return (
                <button
                  key={item.id}
                  onClick={() => !soldOut && addItem(item)}
                  disabled={soldOut}
                  className={clsx(
                    "group relative overflow-hidden rounded-2xl border border-border bg-surface p-5 text-left shadow-sm transition-all duration-200",
                    soldOut
                      ? "opacity-45 cursor-not-allowed"
                      : "hover:border-teal-400 hover:bg-teal-50/40 hover:shadow-md hover:-translate-y-0.5 active:scale-[0.99]"
                  )}
                >
                  <p className="font-semibold leading-snug text-text-primary group-hover:text-navy-600 transition-colors">
                    {item.name}
                  </p>
                  <p className="text-sm font-semibold text-teal-700 mt-1 tabular-nums">
                    {money(item.price)}
                  </p>
                  {soldOut ? (
                    <p className="text-xs font-semibold text-danger mt-1.5">Sold out</p>
                  ) : lowStock ? (
                    <p className="text-xs font-medium text-warning mt-1.5 tabular-nums">
                      Low stock · {item.availablePortions} left
                    </p>
                  ) : item.availablePortions !== null ? (
                    <p className="text-xs text-text-muted mt-1.5 tabular-nums">
                      {item.availablePortions} in stock
                    </p>
                  ) : null}
                </button>
              );
            })}
            {items.length === 0 && (
              <p className="text-sm text-text-secondary col-span-full">
                No items in this category yet — add some under Manage Menu.
              </p>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <div className="card rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <h2 className="flex items-center gap-2 mb-4 text-lg font-bold">
              <ShoppingCart size={18} strokeWidth={1.8} /> Order
            </h2>

            {order.length === 0 && (
              <p className="text-sm text-text-secondary">Tap menu items to start an order.</p>
            )}

            {order.length > 0 && (
              <div className="space-y-2">
                {order.map((l) => {
                  const menuItem = menuItemMap.get(l.menuItemId);
                  const maxAvailable = menuItem?.availablePortions ?? null;
                  const atMax = maxAvailable !== null && l.quantity >= maxAvailable;
                  return (
                    <div
                      key={l.menuItemId}
                      className="flex items-center gap-2 rounded-xl border border-border bg-bg/40 p-3 text-sm"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="font-medium truncate">{l.name}</p>
                        <p className="text-xs text-text-secondary tabular-nums">
                          {money(l.unitPrice)} each
                          {maxAvailable !== null ? ` · ${maxAvailable} left` : ""}
                        </p>
                      </div>
                      <button
                        onClick={() => changeQty(l.menuItemId, -1)}
                        className="rounded-lg border border-border bg-surface p-1.5 shadow-sm transition-colors hover:bg-teal-50 hover:border-teal-300 hover:text-teal-700"
                        aria-label={`Reduce ${l.name}`}
                      >
                        <Minus size={14} />
                      </button>
                      <span className="w-6 text-center font-medium tabular-nums">
                        {l.quantity}
                      </span>
                      <button
                        onClick={() => changeQty(l.menuItemId, 1)}
                        disabled={atMax}
                        className="rounded-lg border border-border bg-surface p-1.5 shadow-sm transition-colors hover:bg-teal-50 hover:border-teal-300 hover:text-teal-700 disabled:opacity-40 disabled:cursor-not-allowed"
                        aria-label={`Add another ${l.name}`}
                      >
                        <Plus size={14} />
                      </button>
                      <span className="w-20 text-right font-medium tabular-nums">
                        {money(l.unitPrice * l.quantity)}
                      </span>
                    </div>
                  );
                })}
                <button
                  onClick={clearOrder}
                  className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-danger pt-1"
                >
                  <Trash2 size={13} /> Clear order
                </button>
              </div>
            )}

            <div className="mt-4 rounded-xl border border-border bg-bg/40 p-4 space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-text-secondary">Subtotal</span>
                <span className="tabular-nums">{money(subtotal)}</span>
              </div>
              <div className="flex justify-between font-bold text-base pt-3 border-t border-border">
                <span>Total</span>
                <span className="tabular-nums">{money(total)}</span>
              </div>
            </div>
          </div>

          <div className="card rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <div className="grid grid-cols-2 gap-2 mb-5 p-1 rounded-xl bg-bg/60 border border-border">
              <button
                onClick={() => setMode("ROOM")}
                className={clsx(
                  "rounded-lg px-3 py-3 text-sm font-semibold border transition-all duration-200",
                  mode === "ROOM"
                    ? "bg-teal-600 border-teal-600 text-white shadow-md"
                    : "bg-transparent border-transparent text-text-secondary hover:bg-navy-50 hover:border-navy-200 hover:text-navy-700"
                )}
              >
                Charge to Room
              </button>
              <button
                onClick={() => setMode("PAY")}
                className={clsx(
                  "rounded-lg px-3 py-3 text-sm font-semibold border transition-all duration-200",
                  mode === "PAY"
                    ? "bg-teal-600 border-teal-600 text-white shadow-md"
                    : "bg-transparent border-transparent text-text-secondary hover:bg-navy-50 hover:border-navy-200 hover:text-navy-700"
                )}
              >
                Pay Now
              </button>
            </div>

            <label className="block text-sm font-medium mb-1.5">Table / note (optional)</label>
            <input
              value={tableNumber}
              onChange={(e) => setTableNumber(e.target.value)}
              placeholder="e.g. 4"
              className={inputClass()}
            />

            {mode === "ROOM" ? (
              <div className="mt-3">
                <label className="block text-sm font-medium mb-1.5">Charge to</label>
                <select
                  value={folioId}
                  onChange={(e) => setFolioId(e.target.value)}
                  className={inputClass()}
                >
                  {folios.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                  {folios.length === 0 && <option value="">No in-house guests</option>}
                </select>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <div>
                  <label className="block text-sm font-medium mb-1.5">Payment method</label>
                  <select
                    value={methodId}
                    onChange={(e) => setMethodId(e.target.value)}
                    className={inputClass()}
                  >
                    {methods.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">
                    Customer name (optional)
                  </label>
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className={inputClass()}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">
                    Reference (e.g. M-Pesa code)
                  </label>
                  <input
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className={inputClass()}
                  />
                </div>
              </div>
            )}

            {error && (
              <p className="text-sm text-danger bg-danger/5 border border-danger/20 rounded-control px-3 py-2 mt-3">
                {error}
              </p>
            )}
            {success && (
              <p className="text-sm text-success bg-success/5 border border-success/20 rounded-control px-3 py-2 mt-3">
                {success}
              </p>
            )}

            <button
              onClick={submit}
              disabled={loading || order.length === 0 || (mode === "ROOM" && !folioId)}
              className="btn-primary w-full mt-4 tabular-nums"
            >
              {loading
                ? "Processing..."
                : mode === "ROOM"
                ? `Post to Room · ${money(total)}`
                : `Take Payment · ${money(total)}`}
            </button>

            <p className="text-xs text-text-secondary mt-3">
              Charging to a room adds the items to the guest folio as Restaurant charges. Paying
              now records the sale immediately so it counts toward today&apos;s revenue.
            </p>
          </div>

          <div className="card rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <h2 className="flex items-center gap-2 mb-4 text-base font-bold">
              <UtensilsCrossed size={17} strokeWidth={1.8} /> Recent Restaurant Activity
            </h2>
            <div className="space-y-3">
              {activity.map((a) => (
                <div key={a.id} className="flex justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium truncate">{a.description}</p>
                    <p className="text-xs text-text-secondary">
                      {a.roomNumber ? `Room ${a.roomNumber} · ` : ""}
                      {a.guestName}
                    </p>
                    <p className="text-xs text-text-muted tabular-nums" suppressHydrationWarning>
                      {new Date(a.createdAt).toLocaleTimeString("en-KE", {
                        timeZone: HOTEL_TIMEZONE,
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-medium tabular-nums">{money(a.total)}</p>
                    <p
                      className={clsx(
                        "text-xs",
                        a.settled ? "text-success" : "text-gold-600 font-medium"
                      )}
                    >
                      {a.settled ? "Paid" : "On folio"}
                    </p>
                  </div>
                </div>
              ))}
              {activity.length === 0 && (
                <p className="text-sm text-text-secondary">No restaurant orders yet today.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {canManageMenu && manageOpen && (
        <ManageMenuModal
          menu={menu}
          inventoryItems={inventoryOptions}
          onClose={() => setManageOpen(false)}
          onChanged={loadMenu}
        />
      )}
    </div>
  );
}

function ManageMenuModal({
  menu,
  inventoryItems,
  onClose,
  onChanged,
}: {
  menu: Category[];
  inventoryItems: InventoryOption[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [categoryId, setCategoryId] = useState(menu[0]?.id ?? "");
  const [itemName, setItemName] = useState("");
  const [itemPrice, setItemPrice] = useState("");
  const [addTrackingMode, setAddTrackingMode] = useState<"untracked" | "direct">("untracked");
  const [addInventoryItemId, setAddInventoryItemId] = useState("");
  const [addDeductionQty, setAddDeductionQty] = useState("1");

  const [newCategory, setNewCategory] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Inline editing state for existing menu items (lets managers link Soda/Del Monte or edit price)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editCategoryId, setEditCategoryId] = useState("");
  const [editTrackingMode, setEditTrackingMode] = useState<"untracked" | "direct">("untracked");
  const [editInventoryItemId, setEditInventoryItemId] = useState("");
  const [editDeductionQty, setEditDeductionQty] = useState("1");

  const selectedAddInv = inventoryItems.find((i) => i.id === addInventoryItemId);
  const selectedEditInv = inventoryItems.find((i) => i.id === editInventoryItemId);

  // Suggest matching stock item automatically when manager types a product name (e.g. "Soda" or "Del Monte")
  const suggestedStockMatch = useMemo(() => {
    if (addTrackingMode !== "untracked") return null;
    const q = itemName.trim().toLowerCase();
    if (q.length < 2) return null;
    return (
      inventoryItems.find((inv) => {
        const invName = inv.name.toLowerCase();
        return invName === q || invName.includes(q) || q.includes(invName);
      }) ?? null
    );
  }, [addTrackingMode, itemName, inventoryItems]);

  function startEdit(item: MenuItem, catId: string) {
    setErr(null);
    setMsg(null);
    setEditingId(item.id);
    setEditName(item.name);
    setEditPrice(String(item.price));
    setEditCategoryId(catId);
    if (item.trackingType === "direct" && item.inventoryItemId) {
      setEditTrackingMode("direct");
      setEditInventoryItemId(item.inventoryItemId);
      setEditDeductionQty(String(item.stockDeductionQty ?? 1));
    } else {
      setEditTrackingMode("untracked");
      setEditInventoryItemId("");
      setEditDeductionQty("1");
    }
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);

    if (addTrackingMode === "direct" && !addInventoryItemId) {
      setErr("Choose which inventory item should be deducted when this item is sold.");
      return;
    }

    setLoading(true);
    const res = await fetch("/api/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: itemName,
        price: Number(itemPrice),
        categoryId,
        inventoryItemId: addTrackingMode === "direct" ? addInventoryItemId : null,
        stockDeductionQty: addTrackingMode === "direct" ? Number(addDeductionQty) || 1 : 1,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);

    if (!res.ok) {
      setErr(data.error || "Could not add item.");
      return;
    }

    setItemName("");
    setItemPrice("");
    setAddTrackingMode("untracked");
    setAddInventoryItemId("");
    setAddDeductionQty("1");
    setMsg("Item added and POS updated.");
    await onChanged();
  }

  async function saveEdit(item: MenuItem) {
    setErr(null);
    setMsg(null);

    if (item.trackingType !== "recipe" && editTrackingMode === "direct" && !editInventoryItemId) {
      setErr("Choose an inventory item to deduct on each sale.");
      return;
    }

    setLoading(true);
    const payload: Record<string, unknown> = {
      name: editName,
      price: Number(editPrice),
      categoryId: editCategoryId,
    };

    if (item.trackingType !== "recipe") {
      payload.inventoryItemId = editTrackingMode === "direct" ? editInventoryItemId : null;
      payload.stockDeductionQty =
        editTrackingMode === "direct" ? Number(editDeductionQty) || 1 : 1;
    }

    const res = await fetch(`/api/menu/items/${item.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);

    if (!res.ok) {
      setErr(data.error || "Could not save changes.");
      return;
    }

    setEditingId(null);
    setMsg(`Updated "${editName.trim() || item.name}".`);
    await onChanged();
  }

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setErr(null);
    setMsg(null);
    const res = await fetch("/api/menu/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newCategory }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setErr(data.error || "Could not add category.");
      return;
    }
    setNewCategory("");
    setMsg("Category added.");
    await onChanged();
  }

  async function removeItem(id: string) {
    if (!confirm("Remove this item from the menu?")) return;
    setErr(null);
    setMsg(null);
    const res = await fetch(`/api/menu/items/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setErr("Could not remove item.");
      return;
    }
    if (editingId === id) setEditingId(null);
    setMsg("Item removed from POS.");
    await onChanged();
  }

  async function removeCategory(category: Category) {
    if (
      !confirm(
        `Delete the empty category "${category.name}"? Required categories cannot be deleted.`
      )
    ) {
      return;
    }

    setLoading(true);
    setErr(null);
    setMsg(null);
    const res = await fetch(`/api/menu/categories/${category.id}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setErr(data.error || "Could not delete the category.");
      return;
    }

    setMsg(`Category "${category.name}" deleted.`);
    await onChanged();
  }

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="card w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2>Manage Menu</h2>
          <button onClick={onClose} className="text-text-secondary hover:text-text-primary">
            <X size={18} />
          </button>
        </div>

        {err && (
          <p className="text-sm text-danger bg-danger/5 border border-danger/20 rounded-control px-3 py-2 mb-3">
            {err}
          </p>
        )}
        {msg && (
          <p className="text-sm text-success bg-success/5 border border-success/20 rounded-control px-3 py-2 mb-3">
            {msg}
          </p>
        )}

        <form onSubmit={addItem} className="space-y-3">
          <p className="text-sm font-medium">Add a menu item</p>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className={inputClass()}
          >
            {menu.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            placeholder="Item name (e.g. Del Monte, Soda, Grilled Chicken)"
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
            required
            className={inputClass()}
          />
          <input
            type="number"
            step="0.01"
            min="0"
            placeholder="Price (KSh)"
            value={itemPrice}
            onChange={(e) => setItemPrice(e.target.value)}
            required
            className={inputClass()}
          />

          <div className="rounded-xl border border-border bg-bg/40 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-text-secondary">
                Stock deduction on sale
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-surface p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setAddTrackingMode("untracked")}
                  className={clsx(
                    "px-2.5 py-1 rounded-md font-medium transition-colors",
                    addTrackingMode === "untracked"
                      ? "bg-navy-500 text-white"
                      : "text-text-secondary hover:text-text-primary"
                  )}
                >
                  Not tracked
                </button>
                <button
                  type="button"
                  onClick={() => setAddTrackingMode("direct")}
                  className={clsx(
                    "px-2.5 py-1 rounded-md font-medium transition-colors",
                    addTrackingMode === "direct"
                      ? "bg-teal-600 text-white"
                      : "text-text-secondary hover:text-text-primary"
                  )}
                >
                  Link stock item
                </button>
              </div>
            </div>

            {suggestedStockMatch && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs">
                <span className="text-navy-700">
                  Found stock item <strong>{suggestedStockMatch.name}</strong> (
                  {formatStockQty(suggestedStockMatch.currentStock, suggestedStockMatch.unit)})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAddTrackingMode("direct");
                    setAddInventoryItemId(suggestedStockMatch.id);
                    setAddDeductionQty("1");
                  }}
                  className="shrink-0 font-semibold text-teal-700 hover:underline inline-flex items-center gap-1"
                >
                  <Link2 size={12} /> Link
                </button>
              </div>
            )}

            {addTrackingMode === "direct" ? (
              <div className="grid grid-cols-[1fr_110px] gap-2">
                <div>
                  <label className="block text-[11px] text-text-secondary mb-1">
                    Inventory item to deduct
                  </label>
                  <select
                    value={addInventoryItemId}
                    onChange={(e) => setAddInventoryItemId(e.target.value)}
                    className={compactInputClass()}
                  >
                    <option value="">Choose stock item...</option>
                    {inventoryItems.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.name} · {formatStockQty(inv.currentStock, inv.unit)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-text-secondary mb-1">
                    Qty / sale ({selectedAddInv?.unit ?? "unit"})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={addDeductionQty}
                    onChange={(e) => setAddDeductionQty(e.target.value)}
                    className={clsx(compactInputClass(), "tabular-nums")}
                  />
                </div>
                <p className="col-span-2 text-[11px] text-text-muted">
                  Use this for standalone drinks &amp; products (e.g. 1 pcs per Soda or Del Monte).
                  For multi-ingredient kitchen dishes, create a recipe in Inventory → Recipes.
                </p>
              </div>
            ) : (
              <p className="text-[11px] text-text-muted">
                Tip: link standalone drinks here, or attach multi-ingredient recipes later under
                Inventory → Recipes.
              </p>
            )}
          </div>

          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading ? "Saving..." : "Add Item"}
          </button>
        </form>

        <form onSubmit={addCategory} className="space-y-3 border-t border-border pt-4 mt-4">
          <p className="text-sm font-medium">Add a category</p>
          <input
            placeholder="e.g. Desserts"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            required
            className={inputClass()}
          />
          <button type="submit" disabled={loading} className="btn-secondary w-full">
            Add Category
          </button>
        </form>

        <div className="border-t border-border pt-4 mt-4 space-y-2">
          <div>
            <p className="text-sm font-medium">Manage categories</p>
            <p className="text-xs text-text-muted mt-1">
              Empty extra categories can be deleted. Breakfast, Lunch, Dinner, and Ala carte are
              required.
            </p>
          </div>
          {menu.map((category) => {
            const required = isRequiredMenuCategory(category.name);
            return (
              <div
                key={category.id}
                className="flex items-center justify-between gap-3 border border-border rounded-control px-3 py-2 text-sm"
              >
                <div>
                  <p className="font-medium">{category.name}</p>
                  <p className="text-xs text-text-muted tabular-nums">
                    {category.items.length} active item{category.items.length === 1 ? "" : "s"}
                  </p>
                </div>
                {required ? (
                  <span className="badge bg-navy-50 text-navy-700">Required</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => removeCategory(category)}
                    disabled={loading}
                    className="inline-flex items-center gap-1 text-xs font-medium text-danger hover:underline disabled:opacity-50"
                  >
                    <Trash2 size={13} /> Delete
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="border-t border-border pt-4 mt-4 space-y-3">
          <div>
            <p className="text-sm font-medium">Current items &amp; stock links</p>
            <p className="text-xs text-text-muted mt-0.5">
              Click Edit on any item to link it to inventory or adjust its price.
            </p>
          </div>
          {menu.map((c) => (
            <div key={c.id}>
              <p className="text-xs uppercase tracking-wide text-text-muted mb-1">{c.name}</p>
              <div className="space-y-1.5">
                {c.items.map((i) => {
                  const isEditing = editingId === i.id;
                  return (
                    <div
                      key={i.id}
                      className="border border-border rounded-control px-3 py-2 text-sm bg-surface"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium truncate">
                            {i.name}{" "}
                            <span className="text-text-secondary font-normal tabular-nums">
                              — {money(i.price)}
                            </span>
                          </p>
                          {i.trackingType === "direct" ? (
                            <p className="text-xs text-teal-700 mt-0.5 tabular-nums">
                              Deducts {i.stockDeductionQty} {i.inventoryUnit} ·{" "}
                              {i.inventoryItemName} ({i.availablePortions} left)
                            </p>
                          ) : i.trackingType === "recipe" ? (
                            <p className="text-xs text-navy-700 mt-0.5 tabular-nums">
                              Recipe-tracked ({i.availablePortions} left)
                            </p>
                          ) : (
                            <p className="text-xs text-text-muted mt-0.5">Not linked to stock</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 pt-0.5">
                          <button
                            type="button"
                            onClick={() => (isEditing ? setEditingId(null) : startEdit(i, c.id))}
                            className="inline-flex items-center gap-1 text-xs font-medium text-navy-600 hover:underline"
                          >
                            <Pencil size={12} /> {isEditing ? "Close" : "Edit"}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeItem(i.id)}
                            className="text-text-secondary hover:text-danger"
                            aria-label={`Remove ${i.name}`}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <div className="mt-3 pt-3 border-t border-border space-y-2.5">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[11px] text-text-secondary mb-1">
                                Name
                              </label>
                              <input
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className={compactInputClass()}
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-text-secondary mb-1">
                                Price (KSh)
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={editPrice}
                                onChange={(e) => setEditPrice(e.target.value)}
                                className={clsx(compactInputClass(), "tabular-nums")}
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] text-text-secondary mb-1">
                              Category
                            </label>
                            <select
                              value={editCategoryId}
                              onChange={(e) => setEditCategoryId(e.target.value)}
                              className={compactInputClass()}
                            >
                              {menu.map((cat) => (
                                <option key={cat.id} value={cat.id}>
                                  {cat.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          {i.trackingType === "recipe" ? (
                            <p className="text-xs text-text-secondary bg-bg/60 rounded-lg px-2.5 py-2 border border-border">
                              Stock is tracked via a kitchen recipe. Manage ingredients under{" "}
                              <strong>Inventory → Recipes</strong>.
                            </p>
                          ) : (
                            <div className="space-y-2 rounded-lg bg-bg/50 border border-border p-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-text-secondary">
                                  Direct Stock Link
                                </span>
                                <div className="grid grid-cols-2 gap-1 rounded-md border border-border bg-surface p-0.5 text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() => setEditTrackingMode("untracked")}
                                    className={clsx(
                                      "px-2 py-0.5 rounded font-medium",
                                      editTrackingMode === "untracked"
                                        ? "bg-navy-500 text-white"
                                        : "text-text-secondary"
                                    )}
                                  >
                                    Unlinked
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditTrackingMode("direct")}
                                    className={clsx(
                                      "px-2 py-0.5 rounded font-medium",
                                      editTrackingMode === "direct"
                                        ? "bg-teal-600 text-white"
                                        : "text-text-secondary"
                                    )}
                                  >
                                    Linked
                                  </button>
                                </div>
                              </div>

                              {editTrackingMode === "direct" && (
                                <div className="grid grid-cols-[1fr_92px] gap-2">
                                  <select
                                    value={editInventoryItemId}
                                    onChange={(e) => setEditInventoryItemId(e.target.value)}
                                    className={compactInputClass()}
                                  >
                                    <option value="">Choose stock item...</option>
                                    {inventoryItems.map((inv) => (
                                      <option key={inv.id} value={inv.id}>
                                        {inv.name} ·{" "}
                                        {formatStockQty(inv.currentStock, inv.unit)}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0.01"
                                    value={editDeductionQty}
                                    onChange={(e) => setEditDeductionQty(e.target.value)}
                                    title={`Quantity deducted per sale (${
                                      selectedEditInv?.unit ?? "unit"
                                    })`}
                                    placeholder={selectedEditInv?.unit ?? "qty"}
                                    className={clsx(compactInputClass(), "tabular-nums")}
                                  />
                                </div>
                              )}
                            </div>
                          )}

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium hover:bg-bg"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() => saveEdit(i)}
                              className="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-50"
                            >
                              {loading ? "Saving..." : "Save Changes"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {c.items.length === 0 && <p className="text-xs text-text-muted">No items.</p>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
