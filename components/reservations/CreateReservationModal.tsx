"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { hotelTodayIso, isoDay } from "@/lib/dates";
import type { RoomStatus } from "@prisma/client";
import {
  isBookableToday,
  notBookableReason,
  roomStatusClasses,
  roomStatusDotClasses,
  ROOM_STATUS_LABELS,
  roomStatusRank,
} from "@/lib/room-status";
import {
  findTariff,
  MEAL_PLAN_LABELS,
  MEAL_PLANS,
  OCCUPANCY_LABELS,
  OCCUPANCIES,
  type MealPlanCode,
  type Occupancy,
} from "@/lib/tariffs";

type Room = { id: string; number: string; roomTypeName: string; baseRate: number; status: RoomStatus };
type RoomTypeTariff = { id: string; name: string; baseRate: number | string; mealPlan: string | null };

function inputClass() {
  return "w-full rounded-control border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent";
}

export default function CreateReservationModal({
  rooms,
  defaultRoomId,
  defaultDate,
  canApplyDiscount,
  onClose,
  onCreated,
  onError,
}: {
  rooms: Room[];
  defaultRoomId: string;
  defaultDate: Date;
  canApplyDiscount: boolean;
  onClose: () => void;
  onCreated: (reservationId: string) => void;
  onError: (e: string | null) => void;
}) {
  // Matches Axis Hotel's paper registration card: guest identity,
  // stay dates, and room/tariff. Actual payment is recorded at check-in.
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [nationality, setNationality] = useState("");
  const [vehicleRegistration, setVehicleRegistration] = useState("");
  const [roomId, setRoomId] = useState(defaultRoomId);
  const [checkInDate, setCheckInDate] = useState(isoDay(defaultDate));
  const [checkOutDate, setCheckOutDate] = useState(isoDay(new Date(defaultDate.getTime() + 86_400_000)));
  const [occupancy, setOccupancy] = useState<Occupancy>("SINGLE");
  const [mealPlan, setMealPlan] = useState<MealPlanCode>("BED_ONLY");
  const [adults, setAdults] = useState("1");
  const [children, setChildren] = useState("0");
  const [discount, setDiscount] = useState("");
  const [tariffs, setTariffs] = useState<RoomTypeTariff[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch("/api/room-types")
      .then((r) => r.json())
      .then((t) => setTariffs(t));
  }, []);

  const room = rooms.find((r) => r.id === roomId);

  // Every room can be sold as Single, Double or Twin: the receptionist's choice
  // of occupancy and meal plan picks the tariff.
  const matchedTariff = useMemo(
    () => findTariff(tariffs, occupancy, mealPlan),
    [tariffs, occupancy, mealPlan]
  );
  const rate = matchedTariff ? Number(matchedTariff.baseRate) : 0;

  // Status is a "right now" fact, so it is enforced only when the stay starts
  // today -- a room being cleaned today says nothing about next month.
  const startsToday = checkInDate === hotelTodayIso();
  const selectable = (candidate: Room) => !startsToday || isBookableToday(candidate.status);
  const selectedRoomBlocked = room ? startsToday && !isBookableToday(room.status) : false;
  const roomsForPicker = useMemo(
    () =>
      [...rooms].sort(
        (left, right) =>
          roomStatusRank(left.status) - roomStatusRank(right.status) ||
          left.number.localeCompare(right.number, undefined, { numeric: true })
      ),
    [rooms]
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!matchedTariff) {
      onError("No tariff is set up for this occupancy and meal plan. Add one on the Rooms page.");
      return;
    }
    if (selectedRoomBlocked && room) {
      onError(`Room ${room.number} is ${ROOM_STATUS_LABELS[room.status]}. Choose an available room.`);
      return;
    }
    setLoading(true);
    onError(null);
    const res = await fetch("/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestName,
        guestPhone,
        idNumber,
        nationality,
        vehicleRegistration,
        checkInDate: new Date(checkInDate).toISOString(),
        checkOutDate: new Date(checkOutDate).toISOString(),
        roomId,
        tariffId: matchedTariff.id,
        occupancy,
        mealPlan,
        adults: Number(adults) || 1,
        children: Number(children) || 0,
        discount: canApplyDiscount && discount ? Number(discount) : null,
      }),
    });
    setLoading(false);

    let data: any = null;
    try {
      data = await res.json();
    } catch {
      onError("Lost connection while saving. Please check your connection and try again.");
      return;
    }

    if (!res.ok) {
      onError(data?.error || "Could not create reservation.");
      return;
    }
    onCreated(data.id);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/30 p-4">
      <div className="card w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2>New Reservation</h2>
          <button onClick={onClose} className="text-text-secondary hover:text-text-primary">
            <X size={18} />
          </button>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <p className="text-xs font-medium uppercase tracking-wide text-text-muted">Guest</p>
          <div>
            <label className="block text-sm font-medium mb-1.5">Full Name</label>
            <input value={guestName} onChange={(e) => setGuestName(e.target.value)} required className={inputClass()} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1.5">Phone</label>
              <input value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} className={inputClass()} />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">National ID No.</label>
              <input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} className={inputClass()} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1.5">Nationality</label>
              <input value={nationality} onChange={(e) => setNationality(e.target.value)} className={inputClass()} />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">Vehicle Reg. (optional)</label>
              <input value={vehicleRegistration} onChange={(e) => setVehicleRegistration(e.target.value)} className={inputClass()} />
            </div>
          </div>

          <p className="text-xs font-medium uppercase tracking-wide text-text-muted pt-2">Stay</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1.5">Check-in</label>
              <input type="date" value={checkInDate} onChange={(e) => setCheckInDate(e.target.value)} required className={inputClass()} />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">Check-out</label>
              <input type="date" value={checkOutDate} onChange={(e) => setCheckOutDate(e.target.value)} required className={inputClass()} />
            </div>
          </div>
          <p className="text-xs text-text-muted">Check-out is strictly at 10:00 AM.</p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1.5">Adults</label>
              <input type="number" min="1" value={adults} onChange={(e) => setAdults(e.target.value)} className={inputClass()} />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">Children</label>
              <input type="number" min="0" value={children} onChange={(e) => setChildren(e.target.value)} className={inputClass()} />
            </div>
          </div>

          <p className="text-xs font-medium uppercase tracking-wide text-text-muted pt-2">Room &amp; Tariff</p>

          <div>
            <div className="flex items-baseline justify-between mb-1.5">
              <label className="block text-sm font-medium">Room</label>
              {startsToday && <span className="text-xs text-text-muted">Status is as of now</span>}
            </div>
            <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto rounded-control border border-border p-2">
              {roomsForPicker.map((r) => {
                const usable = selectable(r);
                const chosen = r.id === roomId;
                return (
                  <button
                    type="button"
                    key={r.id}
                    disabled={!usable}
                    title={usable ? undefined : notBookableReason(r.status)}
                    onClick={() => setRoomId(r.id)}
                    className={[
                      "flex items-center justify-between gap-2 rounded-control border px-2.5 py-2 text-left",
                      chosen ? "border-primary-500 ring-1 ring-primary-500" : "border-border",
                      usable ? "hover:border-primary-300" : "opacity-60 cursor-not-allowed",
                    ].join(" ")}
                  >
                    <span className="text-sm font-medium">Room {r.number}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-medium ${roomStatusClasses(r.status)}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${roomStatusDotClasses(r.status)}`} />
                      {ROOM_STATUS_LABELS[r.status]}
                    </span>
                  </button>
                );
              })}
            </div>
            {selectedRoomBlocked && room && (
              <p className="text-xs text-danger mt-1.5">
                Room {room.number} is {ROOM_STATUS_LABELS[room.status]} — {notBookableReason(room.status)}{" "}
                Choose an available room.
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium mb-1.5">Occupancy</label>
            <select
              value={occupancy}
              onChange={(e) => setOccupancy(e.target.value as Occupancy)}
              className={inputClass()}
            >
              {OCCUPANCIES.map((option) => (
                <option key={option} value={option}>
                  {OCCUPANCY_LABELS[option]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium mb-1.5">Meal Plan</label>
            <select
              value={mealPlan}
              onChange={(e) => setMealPlan(e.target.value as MealPlanCode)}
              className={inputClass()}
            >
              {MEAL_PLANS.map((option) => (
                <option key={option} value={option}>
                  {MEAL_PLAN_LABELS[option]}
                </option>
              ))}
            </select>
          </div>

          <div className={canApplyDiscount ? "grid grid-cols-2 gap-3" : ""}>
            <div>
              <label className="block text-sm font-medium mb-1.5">
                Approved rate per night (KSh)
              </label>
              <p className={`${inputClass()} bg-bg font-medium`}>
                {matchedTariff ? rate.toLocaleString() : "--"}
              </p>
            </div>
            {canApplyDiscount && (
              <div>
                <label className="block text-sm font-medium mb-1.5">
                  Discount (KSh, optional)
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className={inputClass()}
                />
              </div>
            )}
          </div>

          <button type="submit" disabled={loading || !matchedTariff} className="btn-primary w-full mt-2">
            {loading ? "Creating..." : "Create Reservation"}
          </button>
        </form>
      </div>
    </div>
  );
}