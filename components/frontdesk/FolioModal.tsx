"use client";

import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { Printer, Receipt, UserPlus, FileText, AlertTriangle } from "lucide-react";
import ModalShell from "@/components/ModalShell";
import ExtraSharingPanel, {
  type ExtraSharingChargeRow,
} from "@/components/rooms/ExtraSharingPanel";

type FolioTab = "folio" | "extraSharing" | "invoice";

type FolioDetail = {
  id: string;
  guestName: string;
  guestPhone: string | null;
  isClosed: boolean;
  reservation: {
    id: string;
    code: string;
    status: string;
    checkInDate: string;
    checkOutDate: string;
    rooms: {
      id: string;
      number: string;
      rate: number;
    }[];
  } | null;
  items: {
    id: string;
    type: string;
    description: string;
    quantity: number;
    unitPrice: number;
    total: number;
    createdAt: string;
    staffName: string | null;
  }[];
  payments: {
    id: string;
    amount: number;
    method: string;
    reference: string | null;
    cashierName: string | null;
    createdAt: string;
  }[];
  extraSharingRate: number;
  extraSharingSummary: {
    activeAdditionalGuests: number;
    activeTotalAmount: number;
    activeCount: number;
    reversedCount: number;
  };
  extraSharingCharges: ExtraSharingChargeRow[];
  required: number;
  paid: number;
  balance: number;
};

type PaymentMethod = { id: string; name: string };

const ITEM_TYPE_LABEL: Record<string, string> = {
  ROOM_CHARGE: "Room",
  EXTRA_SHARING: "Extra Sharing",
  RESTAURANT: "Restaurant",
  LAUNDRY: "Laundry",
  OTHER_SERVICE: "Service",
  TAX: "Tax",
  DISCOUNT: "Discount",
};

function money(value: number) {
  return `KSh ${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatShortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function FolioModal({
  folioId,
  reservationId,
  initialTab = "folio",
  canCheckout,
  canOverrideBalance,
  canConfigureExtraRate,
  onClose,
  onDone,
}: {
  folioId: string;
  reservationId: string;
  initialTab?: FolioTab;
  canCheckout: boolean;
  canOverrideBalance: boolean;
  canConfigureExtraRate?: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [activeTab, setActiveTab] = useState<FolioTab>(initialTab);
  const [folio, setFolio] = useState<FolioDetail | null>(null);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodId, setMethodId] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmingOverrideCheckout, setConfirmingOverrideCheckout] = useState(false);

  const loadFolio = useCallback(async () => {
    const response = await fetch(`/api/folios/${folioId}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load the folio.");
    setFolio(data);
    setAmount(data.balance > 0 ? String(data.balance) : "");
  }, [folioId]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    return () => {
      document.body.classList.remove("printing-invoice");
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const [folioResponse, methodsResponse] = await Promise.all([
          fetch(`/api/folios/${folioId}`),
          fetch("/api/payment-methods"),
        ]);
        const [folioData, methodsData] = await Promise.all([
          folioResponse.json(),
          methodsResponse.json(),
        ]);
        if (!folioResponse.ok) {
          throw new Error(folioData.error || "Could not load the folio.");
        }
        if (!methodsResponse.ok) {
          throw new Error(methodsData.error || "Could not load payment methods.");
        }
        if (!cancelled) {
          setFolio(folioData);
          setAmount(folioData.balance > 0 ? String(folioData.balance) : "");
          setMethods(methodsData);
          setMethodId(methodsData[0]?.id ?? "");
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Could not load the folio.");
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [folioId]);

  async function collectPayment(event: React.FormEvent) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folioId,
          paymentMethodId: methodId,
          amount: Number(amount),
          reference,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not record payment.");
      setReference("");
      await loadFolio();
      onDone();
    } catch (paymentError) {
      setError(
        paymentError instanceof Error ? paymentError.message : "Could not record payment."
      );
    } finally {
      setLoading(false);
    }
  }

  async function executeCheckout(hasBalance: boolean) {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/check-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reservationId,
          allowOutstandingBalance: hasBalance,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not complete checkout.");
      onDone();
      onClose();
    } catch (checkoutError) {
      setError(
        checkoutError instanceof Error ? checkoutError.message : "Could not complete checkout."
      );
    } finally {
      setLoading(false);
    }
  }

  function completeCheckout() {
    if (!folio) return;
    const hasBalance = folio.balance > 0;
    if (hasBalance && !canOverrideBalance) {
      setError("The outstanding balance must be paid before checkout.");
      return;
    }
    if (hasBalance) {
      setConfirmingOverrideCheckout(true);
      return;
    }
    void executeCheckout(false);
  }

  function printInvoice() {
    document.body.classList.add("printing-invoice");
    const cleanup = () => document.body.classList.remove("printing-invoice");
    window.addEventListener("afterprint", cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 1000);
  }

  return (
    <ModalShell
      title={folio ? `${folio.guestName} · Folio` : "Guest Folio"}
      onClose={onClose}
      maxWidth="max-w-3xl"
    >
      {!folio && !error && <p className="text-sm text-text-secondary">Loading...</p>}

      {folio && (
        <div className="space-y-5">
          <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
            <div className="text-xs text-text-secondary space-y-0.5">
              {folio.reservation && (
                <p>
                  <span className="font-bold text-navy-700">{folio.reservation.code}</span>
                  {" · "}Room{" "}
                  {folio.reservation.rooms.map((r) => r.number).join(", ") || "—"}
                  {" · "}
                  {formatShortDate(folio.reservation.checkInDate)} –{" "}
                  {formatShortDate(folio.reservation.checkOutDate)}
                </p>
              )}
              {folio.guestPhone && <p>Phone: {folio.guestPhone}</p>}
            </div>

            <div className="flex items-center gap-1 rounded-xl bg-bg p-1 border border-border/60 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab("folio")}
                className={clsx(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors",
                  activeTab === "folio"
                    ? "bg-navy-500 text-white shadow-sm"
                    : "text-text-secondary hover:text-navy-700"
                )}
              >
                <Receipt size={13} />
                Folio & Payment
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("extraSharing")}
                className={clsx(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors",
                  activeTab === "extraSharing"
                    ? "bg-teal-600 text-white shadow-sm"
                    : "text-text-secondary hover:text-teal-700"
                )}
              >
                <UserPlus size={13} />
                Extra Sharing
                {folio.extraSharingSummary.activeAdditionalGuests > 0 && (
                  <span className="ml-0.5 rounded-full bg-white/20 px-1.5 py-0.5 text-[10px]">
                    +{folio.extraSharingSummary.activeAdditionalGuests}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("invoice")}
                className={clsx(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors",
                  activeTab === "invoice"
                    ? "bg-navy-500 text-white shadow-sm"
                    : "text-text-secondary hover:text-navy-700"
                )}
              >
                <FileText size={13} />
                Checkout Invoice
              </button>
            </div>
          </div>

          {error && (
            <p className="no-print text-sm text-danger bg-danger/5 border border-danger/20 rounded-control px-3 py-2">
              {error}
            </p>
          )}

          {activeTab === "folio" && (
            <div className="space-y-4">
              <div className="border border-border rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-bg/70 border-b border-border text-[10px] uppercase tracking-wider text-text-muted">
                        <th className="py-2.5 px-3 font-bold">Description</th>
                        <th className="py-2.5 px-2 font-bold text-right">Qty</th>
                        <th className="py-2.5 px-2 font-bold text-right">Unit Price</th>
                        <th className="py-2.5 px-3 font-bold text-right">Total</th>
                        <th className="py-2.5 px-3 font-bold">Date / Staff</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {folio.items.map((item) => {
                        const isReversal = item.total < 0 && item.type === "EXTRA_SHARING";
                        return (
                          <tr
                            key={item.id}
                            className={isReversal ? "bg-rose-50/40" : undefined}
                          >
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-navy-900">{item.description}</div>
                              <span
                                className={clsx(
                                  "inline-block mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
                                  item.type === "EXTRA_SHARING"
                                    ? isReversal
                                      ? "bg-rose-100 text-rose-700"
                                      : "bg-teal-50 text-teal-700"
                                    : "bg-bg text-text-muted"
                                )}
                              >
                                {ITEM_TYPE_LABEL[item.type] ?? item.type}
                              </span>
                            </td>
                            <td className="py-2.5 px-2 text-right font-medium">{item.quantity}</td>
                            <td className="py-2.5 px-2 text-right whitespace-nowrap">
                              {money(item.unitPrice)}
                            </td>
                            <td
                              className={clsx(
                                "py-2.5 px-3 text-right font-bold whitespace-nowrap",
                                item.total < 0 ? "text-danger" : "text-navy-900"
                              )}
                            >
                              {money(item.total)}
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-text-secondary whitespace-nowrap">
                              <div>{formatDateTime(item.createdAt)}</div>
                              {item.staffName && (
                                <div className="text-[10px] text-text-muted">
                                  by {item.staffName}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {folio.items.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-4 px-3 text-center text-text-secondary">
                            No charges yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="border border-border rounded-xl px-4 py-3 text-sm space-y-2 bg-bg/30">
                <div className="flex justify-between">
                  <span className="text-text-secondary">Amount required</span>
                  <span className="font-semibold">{money(folio.required)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-secondary">Amount paid</span>
                  <span className="text-success font-semibold">{money(folio.paid)}</span>
                </div>
                <div className="flex justify-between font-bold pt-2 border-t border-border">
                  <span>{folio.balance < 0 ? "Credit" : "Balance due"}</span>
                  <span className={folio.balance > 0 ? "text-danger" : "text-success"}>
                    {money(Math.abs(folio.balance))}
                  </span>
                </div>
              </div>

              {folio.payments.length > 0 && (
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-text-muted mb-2">
                    Payments received
                  </p>
                  <div className="border border-border rounded-xl divide-y divide-border">
                    {folio.payments.map((payment) => (
                      <div key={payment.id} className="px-3 py-2 text-sm">
                        <div className="flex justify-between gap-3">
                          <span>
                            {payment.method} · {formatDateTime(payment.createdAt)}
                            {payment.cashierName ? ` · ${payment.cashierName}` : ""}
                          </span>
                          <span className="font-semibold whitespace-nowrap text-success">
                            {money(payment.amount)}
                          </span>
                        </div>
                        {payment.reference && (
                          <p className="text-xs text-text-muted mt-0.5">
                            Reference: {payment.reference}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!folio.isClosed && folio.balance > 0 && (
                <form onSubmit={collectPayment} className="space-y-2 border-t border-border pt-3">
                  <p className="text-sm font-semibold">Collect Payment</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={methodId}
                      onChange={(event) => setMethodId(event.target.value)}
                      required
                      className="rounded-control border border-border px-3 py-2 text-sm"
                    >
                      {methods.length === 0 && <option value="">No methods available</option>}
                      {methods.map((method) => (
                        <option key={method.id} value={method.id}>
                          {method.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0.01"
                      max={folio.balance}
                      step="0.01"
                      placeholder="Amount (KSh)"
                      value={amount}
                      onChange={(event) => setAmount(event.target.value)}
                      required
                      className="rounded-control border border-border px-3 py-2 text-sm"
                    />
                  </div>
                  <input
                    placeholder="Reference (for example, M-Pesa code) — optional"
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    className="w-full rounded-control border border-border px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={loading || !methodId}
                    className="btn-secondary w-full"
                  >
                    {loading ? "Recording..." : "Record Payment"}
                  </button>
                </form>
              )}

              {!folio.isClosed && folio.balance <= 0 && (
                <p className="text-sm text-success bg-success/5 border border-success/20 rounded-control px-3 py-2 text-center">
                  This folio is fully paid.
                </p>
              )}

              {!folio.isClosed && canCheckout && folio.balance > 0 && !canOverrideBalance && (
                <p className="text-sm text-danger text-center">
                  Collect the outstanding balance before checkout. An Admin or Manager may override.
                </p>
              )}

              {!folio.isClosed &&
                canCheckout &&
                (folio.balance <= 0 || canOverrideBalance) &&
                !confirmingOverrideCheckout && (
                  <button
                    type="button"
                    onClick={completeCheckout}
                    disabled={loading}
                    className="btn-primary w-full"
                  >
                    {loading
                      ? "Processing..."
                      : folio.balance > 0
                      ? "Manager Override & Check Out"
                      : "Complete Checkout"}
                  </button>
                )}

              {!folio.isClosed && confirmingOverrideCheckout && (
                <div className="rounded-xl border border-warning/40 bg-warning/10 p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2 text-xs font-semibold text-navy-900">
                    <AlertTriangle size={16} className="text-warning shrink-0 mt-0.5" />
                    <span>
                      This guest still owes {money(folio.balance)}. Confirm Admin/Manager override
                      to check out with an open balance?
                    </span>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingOverrideCheckout(false)}
                      disabled={loading}
                      className="btn-secondary py-1.5 px-3 text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => executeCheckout(true)}
                      disabled={loading}
                      className="btn-danger py-1.5 px-3 text-xs"
                    >
                      {loading ? "Processing..." : "Confirm Override & Check Out"}
                    </button>
                  </div>
                </div>
              )}

              {folio.isClosed && (
                <p className="text-sm text-text-secondary text-center">This folio is closed.</p>
              )}
            </div>
          )}

          {activeTab === "extraSharing" && (
            <div>
              {folio.reservation ? (
                <ExtraSharingPanel
                  reservationId={folio.reservation.id}
                  rooms={folio.reservation.rooms.map((r) => ({ id: r.id, number: r.number }))}
                  defaultRoomId={folio.reservation.rooms[0]?.id}
                  reservationCode={folio.reservation.code}
                  guestName={folio.guestName}
                  initialRate={folio.extraSharingRate}
                  canEditCharges={canCheckout}
                  canConfigureRate={canConfigureExtraRate ?? canOverrideBalance}
                  isFolioOpen={!folio.isClosed}
                  onChanged={() => {
                    void loadFolio();
                    onDone();
                  }}
                />
              ) : (
                <p className="text-sm text-text-secondary py-6 text-center">
                  Extra sharing charges require a linked hotel stay reservation.
                </p>
              )}
            </div>
          )}

          {activeTab === "invoice" && (
            <div className="space-y-5">
              <div className="no-print flex justify-end">
                <button type="button" onClick={printInvoice} className="btn-primary">
                  <Printer size={16} />
                  Print Checkout Invoice
                </button>
              </div>

              <div className="rounded-2xl border border-border bg-white p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-border pb-4">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.2em] text-teal-600">
                      Axis Hotel Nakuru
                    </p>
                    <h3 className="text-xl font-bold text-navy-900 mt-1">
                      Guest Folio & Checkout Invoice
                    </h3>
                    <p className="text-xs text-text-secondary mt-0.5">
                      Generated {formatDateTime(new Date().toISOString())}
                    </p>
                  </div>
                  <div className="text-xs sm:text-right space-y-1">
                    {folio.reservation && (
                      <p className="font-bold text-navy-800">
                        Ref: {folio.reservation.code}
                      </p>
                    )}
                    <span
                      className={clsx(
                        "inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase",
                        folio.balance <= 0
                          ? "bg-success-bg text-success-text"
                          : "bg-warning-bg text-warning-text"
                      )}
                    >
                      {folio.isClosed
                        ? "Closed / Checked Out"
                        : folio.balance <= 0
                        ? "Settled"
                        : "Balance Due"}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-bg/40 rounded-xl p-3.5 border border-border/60">
                  <div className="space-y-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                      Guest Details
                    </p>
                    <p className="font-bold text-sm text-navy-900">{folio.guestName}</p>
                    {folio.guestPhone && <p className="text-text-secondary">{folio.guestPhone}</p>}
                  </div>
                  {folio.reservation && (
                    <div className="space-y-1 sm:text-right">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                        Stay Summary
                      </p>
                      <p className="font-semibold text-navy-800">
                        Room{" "}
                        {folio.reservation.rooms.map((r) => r.number).join(", ") || "—"}
                      </p>
                      <p className="text-text-secondary">
                        {formatShortDate(folio.reservation.checkInDate)} –{" "}
                        {formatShortDate(folio.reservation.checkOutDate)}
                      </p>
                    </div>
                  )}
                </div>

                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-text-muted mb-2">
                    Itemized Charges
                  </p>
                  <table className="w-full text-left border-collapse text-xs border border-border rounded-lg overflow-hidden">
                    <thead>
                      <tr className="bg-bg/70 border-b border-border text-[10px] uppercase tracking-wider text-text-muted">
                        <th className="py-2 px-3">Description</th>
                        <th className="py-2 px-2">Category</th>
                        <th className="py-2 px-2 text-right">Qty</th>
                        <th className="py-2 px-2 text-right">Unit Price</th>
                        <th className="py-2 px-2">Date / Staff</th>
                        <th className="py-2 px-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {folio.items.map((item) => (
                        <tr key={item.id}>
                          <td className="py-2 px-3 font-medium text-navy-900">
                            {item.description}
                          </td>
                          <td className="py-2 px-2 text-text-secondary">
                            {ITEM_TYPE_LABEL[item.type] ?? item.type}
                          </td>
                          <td className="py-2 px-2 text-right">{item.quantity}</td>
                          <td className="py-2 px-2 text-right whitespace-nowrap">
                            {money(item.unitPrice)}
                          </td>
                          <td className="py-2 px-2 text-[11px] text-text-secondary">
                            {formatShortDate(item.createdAt)}
                            {item.staffName ? ` · ${item.staffName}` : ""}
                          </td>
                          <td
                            className={clsx(
                              "py-2 px-3 text-right font-bold whitespace-nowrap",
                              item.total < 0 ? "text-danger" : "text-navy-900"
                            )}
                          >
                            {money(item.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {folio.payments.length > 0 && (
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-text-muted mb-2">
                      Payments Received
                    </p>
                    <table className="w-full text-left border-collapse text-xs border border-border">
                      <thead>
                        <tr className="bg-bg/70 border-b border-border text-[10px] uppercase tracking-wider text-text-muted">
                          <th className="py-2 px-3">Date / Time</th>
                          <th className="py-2 px-2">Method</th>
                          <th className="py-2 px-2">Reference</th>
                          <th className="py-2 px-2">Received By</th>
                          <th className="py-2 px-3 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {folio.payments.map((payment) => (
                          <tr key={payment.id}>
                            <td className="py-2 px-3">{formatDateTime(payment.createdAt)}</td>
                            <td className="py-2 px-2 font-medium">{payment.method}</td>
                            <td className="py-2 px-2 text-text-secondary">
                              {payment.reference || "—"}
                            </td>
                            <td className="py-2 px-2 text-text-secondary">
                              {payment.cashierName || "Front Desk"}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-success whitespace-nowrap">
                              {money(payment.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex justify-end">
                  <div className="w-full sm:w-72 rounded-xl border border-border bg-bg/40 p-3.5 text-sm space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-text-secondary">Total Charges</span>
                      <span className="font-semibold">{money(folio.required)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-text-secondary">Total Paid</span>
                      <span className="font-semibold text-success">{money(folio.paid)}</span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-2 font-bold text-base">
                      <span>{folio.balance < 0 ? "Credit" : "Balance Due"}</span>
                      <span className={folio.balance > 0 ? "text-danger" : "text-success"}>
                        {money(Math.abs(folio.balance))}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {!folio && error && (
        <p className="text-sm text-danger bg-danger/5 border border-danger/20 rounded-control px-3 py-2">
          {error}
        </p>
      )}
    </ModalShell>
  );
}
