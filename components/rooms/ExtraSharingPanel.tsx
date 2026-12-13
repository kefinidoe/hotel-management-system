"use client";

import { formatHotelDateTime } from "@/lib/dates";
import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Edit3,
  Minus,
  Plus,
  RotateCcw,
  UserPlus,
} from "lucide-react";

export type ExtraSharingRoomOption = {
  id: string;
  number: string;
};

export type ExtraSharingChargeRow = {
  id: string;
  reservationId: string;
  roomId: string;
  roomNumber: string;
  folioId: string;
  folioItemId: string;
  reversalItemId: string | null;
  additionalGuests: number;
  unitRate: number;
  totalAmount: number;
  status: "ACTIVE" | "REVERSED";
  notes: string | null;
  addedByName: string;
  reversedByName: string | null;
  reversalReason: string | null;
  reversedAt: string | null;
  createdAt: string;
};

function money(value: number) {
  return `KSh ${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function generateIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `es-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function ExtraSharingPanel({
  reservationId,
  rooms,
  defaultRoomId,
  reservationCode,
  guestName,
  initialRate = 500,
  canEditCharges,
  canConfigureRate,
  isFolioOpen,
  onChanged,
}: {
  reservationId: string;
  rooms: ExtraSharingRoomOption[];
  defaultRoomId?: string;
  reservationCode: string;
  guestName: string;
  initialRate?: number;
  canEditCharges: boolean;
  canConfigureRate: boolean;
  isFolioOpen: boolean;
  onChanged?: () => void;
}) {
  const [selectedRoomId, setSelectedRoomId] = useState(
    defaultRoomId || rooms[0]?.id || ""
  );
  const [rate, setRate] = useState(initialRate);
  const [charges, setCharges] = useState<ExtraSharingChargeRow[]>([]);
  const [summary, setSummary] = useState({
    activeAdditionalGuests: 0,
    activeTotalAmount: 0,
    activeCount: 0,
    reversedCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [additionalGuests, setAdditionalGuests] = useState(1);
  const [notes, setNotes] = useState("");
  const [pendingConfirm, setPendingConfirm] = useState<{
    roomId: string;
    roomNumber: string;
    additionalGuests: number;
    unitRate: number;
    total: number;
    notes: string;
    idempotencyKey: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [reversingChargeId, setReversingChargeId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState("");
  const [reversing, setReversing] = useState(false);

  const [editingRate, setEditingRate] = useState(false);
  const [newRateInput, setNewRateInput] = useState(String(initialRate));
  const [rateReason, setRateReason] = useState("");
  const [savingRate, setSavingRate] = useState(false);

  const activeRoomId = selectedRoomId || rooms[0]?.id || "";
  const activeRoomNumber =
    rooms.find((r) => r.id === activeRoomId)?.number ?? rooms[0]?.number ?? "";

  const loadCharges = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(
        `/api/extra-sharing?reservationId=${encodeURIComponent(reservationId)}`
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not load extra sharing charges.");
      }
      setRate(data.rate ?? initialRate);
      setNewRateInput(String(data.rate ?? initialRate));
      setCharges(data.charges ?? []);
      setSummary(
        data.summary ?? {
          activeAdditionalGuests: 0,
          activeTotalAmount: 0,
          activeCount: 0,
          reversedCount: 0,
        }
      );
    } catch (loadErr) {
      setError(
        loadErr instanceof Error ? loadErr.message : "Could not load extra sharing charges."
      );
    } finally {
      setLoading(false);
    }
  }, [reservationId, initialRate]);

  useEffect(() => {
    void loadCharges();
  }, [loadCharges]);

  function prepareConfirmation(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!activeRoomId) {
      setError("Please select a room.");
      return;
    }
    const total = Number((additionalGuests * rate).toFixed(2));
    setPendingConfirm({
      roomId: activeRoomId,
      roomNumber: activeRoomNumber,
      additionalGuests,
      unitRate: rate,
      total,
      notes: notes.trim(),
      idempotencyKey: generateIdempotencyKey(),
    });
  }

  async function confirmAndSaveCharge() {
    if (!pendingConfirm || submitting) return;
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const response = await fetch("/api/extra-sharing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reservationId,
          roomId: pendingConfirm.roomId,
          additionalGuests: pendingConfirm.additionalGuests,
          notes: pendingConfirm.notes || null,
          idempotencyKey: pendingConfirm.idempotencyKey,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not post extra sharing charge.");
      }
      const addedCount = pendingConfirm.additionalGuests;
      const addedTotal = pendingConfirm.total;
      setPendingConfirm(null);
      setAdditionalGuests(1);
      setNotes("");
      setSuccessMsg(
        `Posted +${addedCount} additional guest${addedCount > 1 ? "s" : ""} (${money(addedTotal)}) to folio.`
      );
      await loadCharges();
      onChanged?.();
    } catch (saveErr) {
      setError(
        saveErr instanceof Error ? saveErr.message : "Could not post extra sharing charge."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmReversal(chargeId: string) {
    if (reversing) return;
    setReversing(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const response = await fetch(`/api/extra-sharing/${chargeId}/reverse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: reversalReason.trim() || "Charge reversed by front desk",
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not reverse charge.");
      }
      setReversingChargeId(null);
      setReversalReason("");
      setSuccessMsg("Extra sharing charge reversed cleanly with an audit trail entry.");
      await loadCharges();
      onChanged?.();
    } catch (revErr) {
      setError(revErr instanceof Error ? revErr.message : "Could not reverse charge.");
    } finally {
      setReversing(false);
    }
  }

  async function saveHotelRate(event: React.FormEvent) {
    event.preventDefault();
    if (savingRate) return;
    const parsed = Number(newRateInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Extra sharing rate must be greater than zero.");
      return;
    }

    setSavingRate(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const response = await fetch("/api/settings/extra-sharing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rate: parsed,
          reason: rateReason.trim() || "Management rate update",
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Could not update rate.");
      }
      setRate(data.rate);
      setEditingRate(false);
      setRateReason("");
      setSuccessMsg(`Default extra sharing rate updated to ${money(data.rate)} per person.`);
    } catch (rateErr) {
      setError(rateErr instanceof Error ? rateErr.message : "Could not update rate.");
    } finally {
      setSavingRate(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-border bg-bg/50 px-3 py-2.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-text-muted">
            Current Rate
          </p>
          <div className="flex items-center justify-between gap-1 mt-1">
            <p className="text-sm font-black text-navy-700">{money(rate)}</p>
            {canConfigureRate && (
              <button
                type="button"
                onClick={() => setEditingRate((v) => !v)}
                className="text-[11px] font-bold text-teal-700 hover:underline inline-flex items-center gap-0.5"
              >
                <Edit3 size={11} />
                Rate
              </button>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-border bg-bg/50 px-3 py-2.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-text-muted">
            Extra Guests
          </p>
          <p className="text-sm font-black text-navy-700 mt-1">
            +{summary.activeAdditionalGuests}
          </p>
        </div>

        <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-teal-700">
            Extra Sharing Total
          </p>
          <p className="text-sm font-black text-teal-800 mt-1">
            {money(summary.activeTotalAmount)}
          </p>
        </div>
      </div>

      {editingRate && canConfigureRate && (
        <form
          onSubmit={saveHotelRate}
          className="rounded-xl border border-navy-200 bg-navy-50/50 p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-navy-800">
              Configure Hotel-Wide Extra Sharing Rate (KES / person)
            </p>
            <button
              type="button"
              onClick={() => setEditingRate(false)}
              className="text-xs font-semibold text-text-muted hover:text-navy-700"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="number"
              min="1"
              step="1"
              value={newRateInput}
              onChange={(e) => setNewRateInput(e.target.value)}
              placeholder="Rate (KSh)"
              className="w-full rounded-control border border-border bg-white px-2.5 py-1.5 text-xs"
              required
            />
            <input
              type="text"
              value={rateReason}
              onChange={(e) => setRateReason(e.target.value)}
              placeholder="Reason for change (audit log)"
              className="w-full rounded-control border border-border bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={savingRate} className="btn-primary py-1.5 px-3 text-xs">
              {savingRate ? "Saving..." : "Update Rate"}
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="rounded-xl border border-danger/25 bg-danger-bg px-3 py-2 text-xs font-semibold text-danger flex items-center gap-2">
          <AlertCircle size={15} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-success/25 bg-success-bg px-3 py-2 text-xs font-semibold text-success-text flex items-center gap-2">
          <CheckCircle2 size={15} className="shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {canEditCharges && isFolioOpen && (
        <div className="rounded-2xl border border-border bg-white p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserPlus size={16} className="text-teal-600" />
              <h4 className="text-xs font-black uppercase tracking-wider text-navy-800">
                Add Extra Sharing / Visitor
              </h4>
            </div>
            <span className="text-[11px] font-semibold text-text-muted">
              {guestName} · {reservationCode}
            </span>
          </div>

          {!pendingConfirm ? (
            <form onSubmit={prepareConfirmation} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {rooms.length > 1 && (
                  <div>
                    <label className="block text-[11px] font-bold text-text-muted uppercase mb-1">
                      Room
                    </label>
                    <select
                      value={activeRoomId}
                      onChange={(e) => setSelectedRoomId(e.target.value)}
                      className="w-full rounded-control border border-border px-2.5 py-2 text-xs"
                    >
                      {rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          Room {r.number}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-text-muted uppercase mb-1">
                    Additional Guest(s)
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Decrease guests"
                      onClick={() => setAdditionalGuests((v) => Math.max(1, v - 1))}
                      disabled={additionalGuests <= 1}
                      className="p-2 rounded-lg border border-border bg-bg/60 hover:bg-bg disabled:opacity-40"
                    >
                      <Minus size={14} />
                    </button>
                    <span className="w-10 text-center text-sm font-black text-navy-900">
                      {additionalGuests}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase guests"
                      onClick={() => setAdditionalGuests((v) => Math.min(20, v + 1))}
                      disabled={additionalGuests >= 20}
                      className="p-2 rounded-lg border border-border bg-bg/60 hover:bg-bg disabled:opacity-40"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>

                <div className={rooms.length === 1 ? "sm:col-span-1" : "sm:col-span-2"}>
                  <label className="block text-[11px] font-bold text-text-muted uppercase mb-1">
                    Visitor Name / Note (optional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    maxLength={250}
                    placeholder="E.g. Visitor staying overnight"
                    className="w-full rounded-control border border-border px-2.5 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-border/60">
                <div className="text-xs">
                  <span className="text-text-secondary">Charge to post: </span>
                  <span className="font-black text-navy-900">
                    {money(additionalGuests * rate)}
                  </span>
                </div>
                <button type="submit" className="btn-teal py-2 px-4 text-xs">
                  Review & Add Charge
                </button>
              </div>
            </form>
          ) : (
            <div className="rounded-xl border border-teal-300 bg-teal-50/60 p-3.5 space-y-3">
              <p className="text-xs font-bold text-navy-900">
                Confirm Extra Sharing Charge before posting to folio:
              </p>
              <div className="text-xs space-y-1 text-navy-800 bg-white rounded-lg p-2.5 border border-teal-200">
                <div className="flex justify-between">
                  <span>Room</span>
                  <span className="font-bold">Room {pendingConfirm.roomNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span>Additional person(s)</span>
                  <span className="font-bold">
                    {pendingConfirm.additionalGuests} × {money(pendingConfirm.unitRate)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-border/60 pt-1">
                  <span className="font-bold">Separate Folio Charge</span>
                  <span className="font-black text-teal-700">{money(pendingConfirm.total)}</span>
                </div>
                {pendingConfirm.notes && (
                  <p className="text-[11px] text-text-secondary pt-1">
                    Note: {pendingConfirm.notes}
                  </p>
                )}
              </div>
              <p className="text-[11px] text-text-secondary">
                Room accommodation pricing will not be altered.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingConfirm(null)}
                  disabled={submitting}
                  className="btn-secondary py-1.5 px-3 text-xs"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={confirmAndSaveCharge}
                  disabled={submitting}
                  className="btn-primary py-1.5 px-4 text-xs"
                >
                  {submitting ? "Posting..." : "Confirm & Post Charge"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!isFolioOpen && (
        <p className="text-xs text-text-muted italic">
          This folio is closed. Extra sharing charges cannot be added or reversed.
        </p>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[11px] font-black uppercase tracking-widest text-text-muted">
            Extra Sharing History ({charges.length})
          </h4>
        </div>

        {loading ? (
          <p className="text-xs text-text-secondary py-3">Loading extra sharing history...</p>
        ) : charges.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border py-5 text-center text-xs text-text-muted">
            No extra sharing / visitor charges recorded for this stay.
          </div>
        ) : (
          <div className="space-y-2">
            {charges.map((charge) => {
              const isReversed = charge.status === "REVERSED";
              const isConfirmingReverse = reversingChargeId === charge.id;
              return (
                <div
                  key={charge.id}
                  className={clsx(
                    "rounded-xl border p-3 text-xs space-y-2",
                    isReversed
                      ? "border-border/60 bg-bg/50 opacity-85"
                      : "border-border bg-white"
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-navy-900">
                          +{charge.additionalGuests} Guest{charge.additionalGuests > 1 ? "s" : ""} · Room{" "}
                          {charge.roomNumber}
                        </span>
                        <span
                          className={clsx(
                            "rounded-full px-2 py-0.5 text-[10px] font-bold uppercase",
                            isReversed
                              ? "bg-rose-100 text-rose-700"
                              : "bg-teal-50 text-teal-700"
                          )}
                        >
                          {isReversed ? "Reversed" : "Active"}
                        </span>
                      </div>
                      <p className="text-[11px] text-text-secondary flex items-center gap-1">
                        <Clock size={11} />
                        <span suppressHydrationWarning>{formatHotelDateTime(charge.createdAt)}</span> · Recorded by{" "}
                        <span className="font-semibold text-navy-700">{charge.addedByName}</span>
                      </p>
                      {charge.notes && (
                        <p className="text-[11px] text-text-secondary">Note: {charge.notes}</p>
                      )}
                      {isReversed && charge.reversedAt && (
                        <p className="text-[11px] text-rose-700">
                          Reversed <span suppressHydrationWarning>{formatHotelDateTime(charge.reversedAt)}</span> by{" "}
                          {charge.reversedByName ?? "Staff"}
                          {charge.reversalReason ? ` — ${charge.reversalReason}` : ""}
                        </p>
                      )}
                    </div>

                    <div className="text-right shrink-0 space-y-1">
                      <p
                        className={clsx(
                          "font-black text-sm",
                          isReversed ? "line-through text-text-muted" : "text-navy-900"
                        )}
                      >
                        {money(charge.totalAmount)}
                      </p>
                      <p className="text-[10px] text-text-muted">
                        {charge.additionalGuests} × {money(charge.unitRate)}
                      </p>
                      {!isReversed && canEditCharges && isFolioOpen && !isConfirmingReverse && (
                        <button
                          type="button"
                          onClick={() => {
                            setReversingChargeId(charge.id);
                            setReversalReason("");
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-danger/30 bg-danger/5 px-2 py-1 text-[11px] font-bold text-danger hover:bg-danger/10"
                        >
                          <RotateCcw size={11} />
                          Reverse
                        </button>
                      )}
                    </div>
                  </div>

                  {isConfirmingReverse && (
                    <div className="rounded-lg border border-danger/25 bg-danger/5 p-2.5 space-y-2">
                      <p className="font-bold text-danger">
                        Reverse {money(charge.totalAmount)}? A negative reversal entry will be added to the folio (the original record remains for audit).
                      </p>
                      <input
                        type="text"
                        value={reversalReason}
                        onChange={(e) => setReversalReason(e.target.value)}
                        placeholder="Reason for reversal (e.g. visitor did not stay)"
                        className="w-full rounded-control border border-border bg-white px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setReversingChargeId(null)}
                          disabled={reversing}
                          className="btn-secondary py-1 px-2.5 text-[11px]"
                        >
                          Keep Charge
                        </button>
                        <button
                          type="button"
                          onClick={() => confirmReversal(charge.id)}
                          disabled={reversing}
                          className="btn-danger py-1 px-2.5 text-[11px]"
                        >
                          {reversing ? "Reversing..." : "Confirm Reversal"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
