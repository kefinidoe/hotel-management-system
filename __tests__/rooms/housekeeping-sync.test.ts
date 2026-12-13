import { describe, it, expect, vi } from "vitest";
import {
  expectedHousekeepingStatusForRoom,
  syncHousekeepingTaskForRoom,
} from "../../lib/housekeeping";

function makeTxMock(initialTasks: Array<{ id: string; roomId: string; status: string; assigneeId: string | null }>) {
  let tasks = [...initialTasks];
  const calls = { deleted: [] as string[][], updated: [] as any[], created: [] as any[] };
  const tx = {
    housekeepingTask: {
      findMany: vi.fn(async ({ where }: any) => tasks.filter((t) => t.roomId === where.roomId)),
      deleteMany: vi.fn(async ({ where }: any) => {
        const ids: string[] = where.id.in;
        calls.deleted.push(ids);
        tasks = tasks.filter((t) => !ids.includes(t.id));
        return { count: ids.length };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        calls.updated.push({ id: where.id, data });
        tasks = tasks.map((t) => (t.id === where.id ? { ...t, ...data } : t));
        return tasks.find((t) => t.id === where.id);
      }),
      create: vi.fn(async ({ data }: any) => {
        calls.created.push(data);
        const created = { id: "new-task", assigneeId: null, ...data };
        tasks.push(created);
        return created;
      }),
    },
  } as any;
  return { tx, calls, getTasks: () => tasks };
}

describe("housekeeping <-> room status sync", () => {
  it("maps room statuses to expected housekeeping statuses", () => {
    expect(expectedHousekeepingStatusForRoom("DIRTY")).toBe("NEEDS_CLEANING");
    expect(expectedHousekeepingStatusForRoom("CLEANING", "NEEDS_CLEANING")).toBe("IN_PROGRESS");
    expect(expectedHousekeepingStatusForRoom("CLEANING", "READY_FOR_INSPECTION")).toBe("READY_FOR_INSPECTION");
    expect(expectedHousekeepingStatusForRoom("AVAILABLE")).toBe("READY");
    expect(expectedHousekeepingStatusForRoom("OCCUPIED")).toBe("READY");
    expect(expectedHousekeepingStatusForRoom("MAINTENANCE")).toBeNull();
  });

  it("closes duplicate and stale NEEDS_CLEANING tasks when a room is marked AVAILABLE", async () => {
    const { tx, calls, getTasks } = makeTxMock([
      { id: "t1", roomId: "r5", status: "NEEDS_CLEANING", assigneeId: "staff-1" },
      { id: "t2", roomId: "r5", status: "NEEDS_CLEANING", assigneeId: null },
      { id: "t3", roomId: "r5", status: "READY", assigneeId: null },
    ]);

    await syncHousekeepingTaskForRoom(tx, "r5", "AVAILABLE");

    expect(calls.deleted).toEqual([["t2", "t3"]]);
    expect(calls.updated).toEqual([{ id: "t1", data: { status: "READY" } }]);
    expect(getTasks()).toEqual([
      { id: "t1", roomId: "r5", status: "READY", assigneeId: "staff-1" },
    ]);
  });

  it("reuses existing task instead of duplicating on repeated checkout (DIRTY)", async () => {
    const { tx, calls, getTasks } = makeTxMock([
      { id: "t1", roomId: "r5", status: "READY", assigneeId: "staff-1" },
      { id: "t0", roomId: "r5", status: "NEEDS_CLEANING", assigneeId: null },
    ]);

    await syncHousekeepingTaskForRoom(tx, "r5", "DIRTY", { resetAssignee: true });

    expect(calls.deleted).toEqual([["t0"]]);
    expect(calls.created).toHaveLength(0);
    expect(getTasks()).toEqual([
      { id: "t1", roomId: "r5", status: "NEEDS_CLEANING", assigneeId: null, priority: "normal" },
    ]);
  });

  it("creates a single NEEDS_CLEANING task when a DIRTY room has no task yet", async () => {
    const { tx, calls, getTasks } = makeTxMock([]);

    await syncHousekeepingTaskForRoom(tx, "r8", "DIRTY");

    expect(calls.created).toHaveLength(1);
    expect(getTasks()).toHaveLength(1);
    expect(getTasks()[0].status).toBe("NEEDS_CLEANING");
  });
});
