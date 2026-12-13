"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Settings2,
  BedDouble,
  ChevronRight,
  Sparkles,
  Wrench,
  Ban,
  Clock,
  UserPlus,
} from "lucide-react";
import clsx from "clsx";
import type { RoleName } from "@prisma/client";
import { hasRole, ROLE_GROUPS } from "@/lib/permissions";
import ModalShell from "@/components/ModalShell";
import ExtraSharingPanel from "@/components/rooms/ExtraSharingPanel";

type RoomType = {
  id: string;
  name: string;
  baseRate: number;
};

type ActiveStayInfo = {
  reservationId: string;
  reservationCode: string;
  guestName: string;
  checkInDate: string;
  checkOutDate: string;
  roomRate: number;
  folioId: string | null;
  folioRequired: number;
  folioPaid: number;
  folioBalance: number;
  extraSharingGuests: number;
  extraSharingTotal: number;
};

type Room = {
  id: string;
  number: string;
  floor: string | null;
  status: string;
  notes: string | null;
  roomTypeId: string;
  roomTypeName: string;
  activeStay?: ActiveStayInfo | null;
};

const STATUS_CONFIG: Record<string, { icon: any; label: string; color: string; bg: string; ring: string }> = {
  AVAILABLE: { icon: BedDouble, label: "Available", color: "text-teal-600", bg: "bg-teal-50", ring: "ring-teal-500/20" },
  RESERVED: { icon: Clock, label: "Reserved", color: "text-primary-600", bg: "bg-primary-50", ring: "ring-primary-500/20" },
  OCCUPIED: { icon: Clock, label: "Occupied", color: "text-gold-600", bg: "bg-gold-50", ring: "ring-gold-500/20" },
  DIRTY: { icon: Sparkles, label: "Needs Cleaning", color: "text-info", bg: "bg-info-bg", ring: "ring-info/20" },
  CLEANING: { icon: Sparkles, label: "Cleaning", color: "text-warning", bg: "bg-warning-bg", ring: "ring-warning/20" },
  READY: { icon: BedDouble, label: "Ready", color: "text-success", bg: "bg-success-bg", ring: "ring-success/20" },
  MAINTENANCE: { icon: Wrench, label: "Maintenance", color: "text-danger", bg: "bg-danger-bg", ring: "ring-danger/20" },
  OUT_OF_ORDER: { icon: Ban, label: "Out of Order", color: "text-text-muted", bg: "bg-bg", ring: "ring-border/40" },
};

function money(value: number) {
  return `KSh ${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function RoomsClient({
  currentUserRole,
  initialRooms,
  initialRoomTypes,
  initialExtraSharingRate = 500,
  initialHighlightId = null,
}: {
  currentUserRole: RoleName;
  initialRooms: Room[];
  initialRoomTypes: RoomType[];
  initialExtraSharingRate?: number;
  initialHighlightId?: string | null;
}) {
  const router = useRouter();
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(initialHighlightId);

  useEffect(() => {
    if (initialHighlightId) {
      setSelectedRoomId(initialHighlightId);
    }
  }, [initialHighlightId]);
  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [extraRate, setExtraRate] = useState(initialExtraSharingRate);
  const [error, setError] = useState<string | null>(null);

  const canManage = hasRole(currentUserRole, ROLE_GROUPS.MANAGEMENT);
  const canEditCharges = hasRole(currentUserRole, ROLE_GROUPS.GUEST_STAYS);
  const selectedRoom = initialRooms.find((r) => r.id === selectedRoomId) ?? null;

  const refresh = () => router.refresh();

  return (
    <div className="animate-slide-up space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-navy-500">Rooms & Inventory</h1>
          <p className="text-text-secondary mt-1 font-medium">
            {initialRooms.length} rooms across floors 1–4. Extra Sharing rate: {money(extraRate)} / person.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {canManage && (
            <button
              type="button"
              onClick={() => setRateModalOpen(true)}
              className="btn-secondary"
            >
              <Settings2 size={18} />
              Extra Sharing Rate ({money(extraRate)})
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-danger/25 bg-danger-bg px-4 py-3 text-sm font-semibold text-danger">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
        {initialRooms.map((room) => {
          const config = STATUS_CONFIG[room.status] || STATUS_CONFIG.AVAILABLE;
          const Icon = config.icon;
          const stay = room.activeStay;

          return (
            <button
              key={room.id}
              onClick={() => setSelectedRoomId(room.id)}
              className="group relative flex flex-col bg-white rounded-3xl border border-border shadow-sm hover:shadow-card-hover hover:-translate-y-1 transition-all duration-300 text-left overflow-hidden ring-1 ring-transparent hover:ring-navy-500/10"
            >
              <div
                className={clsx("h-1.5 w-full", config.bg)}
                style={{ backgroundColor: "var(--tw-color-" + config.color.split("-")[1] + "-500)" }}
              />

              <div className="p-5 flex flex-col h-full w-full">
                <div className="flex items-start justify-between mb-4">
                  <div>
                    <p className="text-[10px] font-black text-text-muted uppercase tracking-[0.2em] mb-0.5">Room</p>
                    <p className="text-3xl font-black text-navy-500 tracking-tighter">{room.number}</p>
                  </div>
                  <div className={clsx("p-2 rounded-xl shadow-sm border border-white", config.bg, config.color)}>
                    <Icon size={20} strokeWidth={2.5} />
                  </div>
                </div>

                <div className="space-y-3 mb-5">
                  <div
                    className={clsx(
                      "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border",
                      config.bg,
                      config.color,
                      config.ring.replace("ring-", "border-")
                    )}
                  >
                    <div className="w-1.5 h-1.5 rounded-full bg-current shadow-[0_0_4px_currentColor]" />
                    {config.label}
                  </div>

                  {stay ? (
                    <div className="space-y-1 text-[11px]">
                      <p className="font-bold text-navy-800 truncate">{stay.guestName}</p>
                      {stay.extraSharingGuests > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 border border-teal-200 px-2 py-0.5 text-[10px] font-bold text-teal-700">
                          <UserPlus size={10} />
                          +{stay.extraSharingGuests} Extra ({money(stay.extraSharingTotal)})
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 opacity-60">
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-text-secondary uppercase">
                        <div className="w-1 h-1 rounded-full bg-border" />
                        WiFi
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] font-bold text-text-secondary uppercase">
                        <div className="w-1 h-1 rounded-full bg-border" />
                        TV
                      </div>
                    </div>
                  )}
                </div>

                <div className="mt-auto pt-4 border-t border-border/50 flex items-center justify-between group-hover:border-navy-100 transition-colors">
                  <span className="text-[10px] font-black text-text-muted uppercase tracking-widest">
                    {room.floor ? `Floor ${room.floor}` : "Ground"}
                  </span>
                  <div className="flex items-center gap-1 text-[10px] font-black text-navy-500 opacity-0 group-hover:opacity-100 transition-all -translate-x-2 group-hover:translate-x-0">
                    DETAILS <ChevronRight size={12} strokeWidth={3} />
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {selectedRoom && (
        <RoomDetailModal
          room={selectedRoom}
          roomTypes={initialRoomTypes}
          extraRate={extraRate}
          canManage={canManage}
          canEditCharges={canEditCharges}
          onClose={() => setSelectedRoomId(null)}
          onSaved={refresh}
          onError={setError}
        />
      )}

      {rateModalOpen && canManage && (
        <ExtraSharingRateModal
          currentRate={extraRate}
          onClose={() => setRateModalOpen(false)}
          onUpdated={(nextRate) => {
            setExtraRate(nextRate);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function ExtraSharingRateModal({
  currentRate,
  onClose,
  onUpdated,
}: {
  currentRate: number;
  onClose: () => void;
  onUpdated: (rate: number) => void;
}) {
  const [rateInput, setRateInput] = useState(String(currentRate));
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const parsed = Number(rateInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError("Enter a valid rate greater than 0.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/extra-sharing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rate: parsed,
          reason: reason.trim() || "Updated default extra sharing rate",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update rate.");
      onUpdated(data.rate);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update rate.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title="Extra Sharing Rate Settings" onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={save} className="space-y-4">
        <p className="text-sm text-text-secondary">
          Set the default charge applied per additional sharing guest across the hotel (default KES 500).
        </p>
        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-text-muted mb-1.5">
            Rate per Additional Person (KSh)
          </label>
          <input
            type="number"
            min="1"
            step="1"
            value={rateInput}
            onChange={(e) => setRateInput(e.target.value)}
            required
            className="w-full"
          />
        </div>
        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-text-muted mb-1.5">
            Audit Note (optional)
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="E.g. Seasonal tariff update"
            className="w-full"
          />
        </div>
        {error && (
          <p className="text-xs font-semibold text-danger bg-danger-bg rounded-control px-3 py-2">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? "Saving..." : "Save Rate"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function RoomDetailModal({
  room,
  extraRate,
  canManage,
  canEditCharges,
  onClose,
  onSaved,
  onError,
}: {
  room: Room;
  roomTypes: RoomType[];
  extraRate: number;
  canManage: boolean;
  canEditCharges: boolean;
  onClose: () => void;
  onSaved: () => void;
  onError: (e: string | null) => void;
}) {
  const [status, setStatus] = useState(room.status);
  const [notes, setNotes] = useState(room.notes ?? "");
  const [loading, setLoading] = useState(false);

  async function save() {
    setLoading(true);
    onError(null);
    try {
      const res = await fetch(`/api/rooms/${room.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          notes,
          number: room.number,
          floor: room.floor,
          roomTypeId: room.roomTypeId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not update room.");
      onSaved();
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not update room.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <ModalShell
      title={`Room ${room.number} Details`}
      onClose={onClose}
      maxWidth={room.activeStay ? "max-w-2xl" : "max-w-xl"}
    >
      <div className="space-y-6">
        <div className="bg-navy-50 border border-navy-100 rounded-2xl p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-navy-500 text-white flex items-center justify-center text-xl font-black shrink-0">
              {room.number}
            </div>
            <div>
              <p className="text-xs font-black text-navy-400 uppercase tracking-widest">
                {room.roomTypeName}
              </p>
              <p className="text-sm font-bold text-navy-900 mt-0.5">
                {room.activeStay
                  ? `Checked in: ${room.activeStay.guestName} (${room.activeStay.reservationCode})`
                  : "Bookable as Single, Double or Twin"}
              </p>
            </div>
          </div>
          {room.activeStay && (
            <div className="text-right text-xs shrink-0">
              <p className="text-text-muted font-bold uppercase tracking-wider">Folio Balance</p>
              <p
                className={clsx(
                  "text-sm font-black",
                  room.activeStay.folioBalance > 0 ? "text-danger" : "text-success"
                )}
              >
                {money(room.activeStay.folioBalance)}
              </p>
            </div>
          )}
        </div>

        {room.activeStay && (
          <div className="border-t border-border pt-5 space-y-3">
            <h3 className="text-sm font-black uppercase tracking-wider text-navy-800">
              Extra Sharing / Visitor Charges
            </h3>
            <ExtraSharingPanel
              reservationId={room.activeStay.reservationId}
              rooms={[{ id: room.id, number: room.number }]}
              defaultRoomId={room.id}
              reservationCode={room.activeStay.reservationCode}
              guestName={room.activeStay.guestName}
              initialRate={extraRate}
              canEditCharges={canEditCharges}
              canConfigureRate={canManage}
              isFolioOpen={Boolean(room.activeStay.folioId)}
              onChanged={onSaved}
            />
          </div>
        )}

        <div className="space-y-4 border-t border-border pt-5">
          <div>
            <label className="block text-[11px] font-black uppercase tracking-widest text-text-muted mb-2">
              Room Status
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              disabled={!canManage}
              className="w-full"
            >
              {Object.keys(STATUS_CONFIG).map((s) => (
                <option key={s} value={s}>
                  {STATUS_CONFIG[s].label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-black uppercase tracking-widest text-text-muted mb-2">
              Status Notes
            </label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={!canManage}
              placeholder="E.g. Cleaning in progress, Light bulb needs replacement..."
              className="w-full h-24 resize-none"
            />
          </div>
        </div>

        {canManage && (
          <div className="pt-2">
            <button
              onClick={save}
              disabled={loading}
              className="btn-primary w-full shadow-lg"
            >
              {loading ? "Updating..." : "Save Changes"}
            </button>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
