"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import clsx from "clsx";
import { Download, Printer, Receipt, UserPlus, FileText, AlertTriangle } from "lucide-react";
import { stayNights } from "@/lib/billing";
import { HOTEL_TIMEZONE } from "@/lib/dates";
import ModalShell from "@/components/ModalShell";
import ExtraSharingPanel, {
  type ExtraSharingChargeRow,
} from "@/components/rooms/ExtraSharingPanel";

type FolioTab = "folio" | "extraSharing" | "invoice";

type FolioDetail = {
  id: string;
  guestName: string;
  guestPhone: string | null;
  guestEmail?: string | null;
  guestIdNumber?: string | null;
  guestNationality?: string | null;
  isClosed: boolean;
  reservation: {
    id: string;
    code: string;
    status: string;
    checkInDate: string;
    checkOutDate: string;
    adults?: number;
    children?: number;
    rooms: {
      id: string;
      number: string;
      roomTypeName?: string;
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
    timeZone: HOTEL_TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatShortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    timeZone: HOTEL_TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function getStayNightsCount(checkInIso: string, checkOutIso: string): number | null {
  try {
    return stayNights(new Date(checkInIso), new Date(checkOutIso));
  } catch {
    return null;
  }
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
  const [downloadingPdf, setDownloadingPdf] = useState(false);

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

  async function downloadInvoicePdf() {
    if (!folio || downloadingPdf) return;
    setDownloadingPdf(true);
    setError(null);
    try {
      const { downloadCheckoutInvoicePdf } = await import("@/lib/invoice-pdf");
      await downloadCheckoutInvoicePdf(folio);
    } catch (pdfError) {
      console.error(pdfError);
      setError("Could not generate the PDF checkout invoice.");
    } finally {
      setDownloadingPdf(false);
    }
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

          {activeTab === "invoice" && (() => {
            const invoiceRef = `INV-${folio.reservation?.code ?? folio.id.slice(-8).toUpperCase()}`;
            const nightsCount = folio.reservation
              ? getStayNightsCount(folio.reservation.checkInDate, folio.reservation.checkOutDate)
              : null;
            const statusLabel = folio.isClosed
              ? "Closed / Checked Out"
              : folio.balance <= 0
              ? "Settled"
              : "Balance Due";

            return (
              <div className="space-y-5">
                <div className="no-print flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-text-secondary">
                    Download a branded A4 PDF invoice without browser headers or page links.
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={printInvoice}
                      className="btn-secondary"
                    >
                      <Printer size={16} />
                      Print
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadInvoicePdf()}
                      disabled={downloadingPdf}
                      className="btn-primary"
                    >
                      <Download size={16} />
                      {downloadingPdf ? "Preparing PDF..." : "Download PDF Invoice"}
                    </button>
                  </div>
                </div>

                <div className="invoice-print-sheet rounded-2xl border border-border bg-white overflow-hidden shadow-sm">
                  {/* Executive Navy & Gold Masthead */}
                  <div className="bg-navy-500 text-white px-6 py-5 border-b-4 border-gold-500">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <Image
                          src="/axis-hotel-mark.png"
                          alt="Axis Hotel Nakuru"
                          width={302}
                          height={312}
                          priority
                          className="w-14 h-14 object-contain shrink-0"
                        />
                        <div>
                          <h3 className="text-lg font-bold tracking-wide text-white uppercase">
                            Axis Hotel Nakuru
                          </h3>
                          <p className="text-xs text-gold-300 font-medium">
                            Hospitality &amp; Fine Dining · Nakuru, Kenya
                          </p>
                          <p className="text-xs text-white/80 mt-0.5">
                            Guest Folio &amp; Official Checkout Invoice
                          </p>
                        </div>
                      </div>

                      <div className="sm:text-right space-y-1">
                        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-gold-300">
                          Official Invoice
                        </p>
                        <p className="text-sm font-bold tracking-tight text-white tabular-nums">
                          {invoiceRef}
                        </p>
                        <p className="text-[11px] text-white/75 tabular-nums">
                          Issued: {formatDateTime(new Date().toISOString())}
                        </p>
                        <span
                          className={clsx(
                            "inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                            folio.balance <= 0
                              ? "bg-success-bg text-success-text"
                              : "bg-warning-bg text-warning-text"
                          )}
                        >
                          {statusLabel}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Invoice Body */}
                  <div className="p-6 space-y-6">
                    {/* Guest & Stay Summary */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-bg/60 rounded-xl p-4 border border-border">
                      <div className="space-y-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                          Bill To / Guest Details
                        </p>
                        <p className="font-bold text-sm text-navy-900">{folio.guestName}</p>
                        {(folio.guestPhone || folio.guestEmail) && (
                          <p className="text-text-primary">
                            {[folio.guestPhone ? `Tel: ${folio.guestPhone}` : null, folio.guestEmail]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                        {(folio.guestNationality || folio.guestIdNumber) && (
                          <p className="text-text-secondary">
                            {[
                              folio.guestNationality,
                              folio.guestIdNumber ? `ID/Passport: ${folio.guestIdNumber}` : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                      </div>

                      {folio.reservation ? (
                        <div className="space-y-1 sm:text-right">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                            Stay &amp; Folio Summary
                          </p>
                          <p className="font-bold text-navy-800">
                            {folio.reservation.code} ·{" "}
                            {folio.reservation.rooms
                              .map((r) =>
                                r.roomTypeName
                                  ? `Room ${r.number} (${r.roomTypeName})`
                                  : `Room ${r.number}`
                              )
                              .join(", ") || "—"}
                          </p>
                          <p className="text-text-primary tabular-nums">
                            {formatShortDate(folio.reservation.checkInDate)} –{" "}
                            {formatShortDate(folio.reservation.checkOutDate)}
                            {nightsCount
                              ? ` (${nightsCount} ${nightsCount === 1 ? "night" : "nights"})`
                              : ""}
                          </p>
                          <p className="text-teal-700 font-medium">
                            {[
                              typeof folio.reservation.adults === "number"
                                ? `${folio.reservation.adults} Adult${folio.reservation.adults === 1 ? "" : "s"}`
                                : null,
                              typeof folio.reservation.children === "number" &&
                              folio.reservation.children > 0
                                ? `${folio.reservation.children} Child${folio.reservation.children === 1 ? "" : "ren"}`
                                : null,
                              folio.extraSharingSummary.activeAdditionalGuests > 0
                                ? `+${folio.extraSharingSummary.activeAdditionalGuests} Extra Sharing`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-1 sm:text-right">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                            Folio Summary
                          </p>
                          <p className="font-bold text-navy-800">Walk-in / Direct Folio</p>
                          <p className="text-text-secondary tabular-nums">
                            Folio ID: {folio.id.slice(-8).toUpperCase()}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Itemized Charges */}
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-navy-500 mb-2">
                        Itemized Charges
                      </p>
                      <div className="border border-border rounded-xl overflow-hidden">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-navy-500 text-white text-[10px] uppercase tracking-wider">
                              <th className="py-2.5 px-3 font-bold">Description</th>
                              <th className="py-2.5 px-2 font-bold">Category</th>
                              <th className="py-2.5 px-2 font-bold text-right">Qty</th>
                              <th className="py-2.5 px-2 font-bold text-right">Unit Price</th>
                              <th className="py-2.5 px-2 font-bold">Date / Staff</th>
                              <th className="py-2.5 px-3 font-bold text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/60">
                            {folio.items.map((item, idx) => (
                              <tr
                                key={item.id}
                                className={idx % 2 === 1 ? "bg-bg/45" : "bg-white"}
                              >
                                <td className="py-2.5 px-3 font-semibold text-navy-900">
                                  {item.description}
                                </td>
                                <td className="py-2.5 px-2 text-text-secondary">
                                  {ITEM_TYPE_LABEL[item.type] ?? item.type}
                                </td>
                                <td className="py-2.5 px-2 text-right tabular-nums">
                                  {item.quantity}
                                </td>
                                <td className="py-2.5 px-2 text-right whitespace-nowrap tabular-nums">
                                  {money(item.unitPrice)}
                                </td>
                                <td className="py-2.5 px-2 text-[11px] text-text-secondary">
                                  {formatShortDate(item.createdAt)}
                                  {item.staffName ? ` · ${item.staffName}` : ""}
                                </td>
                                <td
                                  className={clsx(
                                    "py-2.5 px-3 text-right font-bold whitespace-nowrap tabular-nums",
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
                    </div>

                    {/* Payments Received */}
                    {folio.payments.length > 0 && (
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-navy-500 mb-2">
                          Payments Received
                        </p>
                        <div className="border border-border rounded-xl overflow-hidden">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-navy-500 text-white text-[10px] uppercase tracking-wider">
                                <th className="py-2.5 px-3 font-bold">Date / Time</th>
                                <th className="py-2.5 px-2 font-bold">Method</th>
                                <th className="py-2.5 px-2 font-bold">Reference</th>
                                <th className="py-2.5 px-2 font-bold">Received By</th>
                                <th className="py-2.5 px-3 font-bold text-right">Amount</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                              {folio.payments.map((payment, idx) => (
                                <tr
                                  key={payment.id}
                                  className={idx % 2 === 1 ? "bg-bg/45" : "bg-white"}
                                >
                                  <td className="py-2.5 px-3 tabular-nums">
                                    {formatDateTime(payment.createdAt)}
                                  </td>
                                  <td className="py-2.5 px-2 font-semibold text-navy-900">
                                    {payment.method}
                                  </td>
                                  <td className="py-2.5 px-2 text-text-secondary">
                                    {payment.reference || "—"}
                                  </td>
                                  <td className="py-2.5 px-2 text-text-secondary">
                                    {payment.cashierName || "Front Desk"}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-bold text-success whitespace-nowrap tabular-nums">
                                    {money(payment.amount)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Settlement Notes & Financial Summary */}
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 pt-2">
                      <div className="space-y-2 text-xs text-text-secondary max-w-sm">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                          Settlement Notes
                        </p>
                        <p>
                          {folio.balance <= 0
                            ? "All billed accommodation, dining, and service charges have been settled in full."
                            : "Please settle any remaining balance with Front Desk prior to departure."}
                        </p>
                        {folio.extraSharingSummary.activeAdditionalGuests > 0 && (
                          <p className="text-teal-700 font-medium">
                            Extra Sharing: +{folio.extraSharingSummary.activeAdditionalGuests}{" "}
                            visitor(s) billed at {money(folio.extraSharingRate)}/guest.
                          </p>
                        )}
                      </div>

                      <div className="w-full sm:w-72 rounded-xl border border-border bg-bg/60 p-4 text-sm space-y-2 tabular-nums">
                        <div className="flex justify-between">
                          <span className="text-text-secondary">Total Charges</span>
                          <span className="font-semibold text-navy-900">
                            {money(folio.required)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-text-secondary">Total Paid</span>
                          <span className="font-semibold text-success">
                            {money(folio.paid)}
                          </span>
                        </div>
                        <div className="flex justify-between border-t border-gold-400 pt-2.5 font-bold text-base">
                          <span className="text-navy-500">
                            {folio.balance < 0
                              ? "Credit Balance"
                              : folio.balance === 0
                              ? "Settled Balance"
                              : "Balance Due"}
                          </span>
                          <span className={folio.balance > 0 ? "text-danger" : "text-success"}>
                            {money(Math.abs(folio.balance))}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Signatures & Warm Hospitality Footer */}
                    <div className="pt-6 border-t border-border/70 space-y-6">
                      <div className="grid grid-cols-2 gap-10 pt-4 text-[11px] text-text-muted">
                        <div className="border-t border-border pt-2">Guest Signature</div>
                        <div className="border-t border-border pt-2 text-right">
                          Front Desk / Cashier
                        </div>
                      </div>
                      <p className="text-center text-xs text-text-secondary border-t border-gold-300 pt-4">
                        Thank you for choosing Axis Hotel Nakuru. We look forward to welcoming you again.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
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
