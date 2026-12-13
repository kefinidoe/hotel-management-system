import type { HousekeepingStatus, Prisma, RoomStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const ROOM_STATUS_FOR_HOUSEKEEPING: Record<HousekeepingStatus, RoomStatus> = {
  NEEDS_CLEANING: "DIRTY",
  IN_PROGRESS: "CLEANING",
  READY_FOR_INSPECTION: "CLEANING",
  READY: "AVAILABLE",
};

export const VALID_HOUSEKEEPING_STATUSES = new Set<HousekeepingStatus>([
  "NEEDS_CLEANING",
  "IN_PROGRESS",
  "READY_FOR_INSPECTION",
  "READY",
]);

const BOARD_VISIBLE_ROOM_STATUSES = new Set<RoomStatus>([
  "DIRTY",
  "CLEANING",
  "AVAILABLE",
  "READY",
]);

export function expectedHousekeepingStatusForRoom(
  roomStatus: RoomStatus,
  currentTaskStatus?: HousekeepingStatus | null
): HousekeepingStatus | null {
  switch (roomStatus) {
    case "DIRTY":
      return "NEEDS_CLEANING";
    case "CLEANING":
      return currentTaskStatus === "READY_FOR_INSPECTION"
        ? "READY_FOR_INSPECTION"
        : "IN_PROGRESS";
    case "AVAILABLE":
    case "READY":
    case "OCCUPIED":
    case "RESERVED":
      return "READY";
    case "MAINTENANCE":
    case "OUT_OF_ORDER":
    default:
      return null;
  }
}

export async function syncHousekeepingTaskForRoom(
  tx: Prisma.TransactionClient,
  roomId: string,
  roomStatus: RoomStatus,
  options: { resetAssignee?: boolean } = {}
): Promise<void> {
  const existingTasks = await tx.housekeepingTask.findMany({
    where: { roomId },
    orderBy: { updatedAt: "desc" },
  });

  const primary = existingTasks[0] ?? null;
  const duplicateIds = existingTasks.slice(1).map((t) => t.id);

  if (duplicateIds.length > 0) {
    await tx.housekeepingTask.deleteMany({
      where: { id: { in: duplicateIds } },
    });
  }

  const targetStatus = expectedHousekeepingStatusForRoom(roomStatus, primary?.status);
  if (!targetStatus) {
    return;
  }

  if (primary) {
    const needsAssigneeReset = Boolean(options.resetAssignee && primary.assigneeId !== null);
    if (primary.status !== targetStatus || needsAssigneeReset) {
      await tx.housekeepingTask.update({
        where: { id: primary.id },
        data: {
          status: targetStatus,
          ...(options.resetAssignee ? { assigneeId: null } : {}),
          ...(roomStatus === "DIRTY" ? { priority: "normal" } : {}),
        },
      });
    }
    return;
  }

  if (roomStatus === "DIRTY" || roomStatus === "CLEANING") {
    await tx.housekeepingTask.create({
      data: {
        roomId,
        status: targetStatus,
        priority: "normal",
      },
    });
  }
}

export type HousekeepingBoardTask = {
  id: string;
  status: HousekeepingStatus;
  priority: string;
  roomId: string;
  roomNumber: string;
  roomTypeName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  updatedAt: string;
};

export async function getHousekeepingBoardTasks(): Promise<HousekeepingBoardTask[]> {
  const rooms = await prisma.room.findMany({
    where: { isActive: true },
    include: {
      roomType: true,
      housekeepingTasks: {
        include: { assignee: { select: { name: true } } },
        orderBy: { updatedAt: "desc" },
      },
    },
    orderBy: { number: "asc" },
  });

  const deleteIds: string[] = [];
  const updates: { id: string; status: HousekeepingStatus }[] = [];
  const creates: { roomId: string; status: HousekeepingStatus }[] = [];

  for (const room of rooms) {
    const primary = room.housekeepingTasks[0] ?? null;
    if (room.housekeepingTasks.length > 1) {
      for (const extra of room.housekeepingTasks.slice(1)) {
        deleteIds.push(extra.id);
      }
    }

    const expected = expectedHousekeepingStatusForRoom(room.status, primary?.status);
    if (!expected) continue;

    if (primary) {
      if (primary.status !== expected) {
        updates.push({ id: primary.id, status: expected });
      }
    } else if (room.status === "DIRTY" || room.status === "CLEANING") {
      creates.push({ roomId: room.id, status: expected });
    }
  }

  if (deleteIds.length > 0 || updates.length > 0 || creates.length > 0) {
    await prisma.$transaction(async (tx) => {
      if (deleteIds.length > 0) {
        await tx.housekeepingTask.deleteMany({ where: { id: { in: deleteIds } } });
      }
      for (const upd of updates) {
        await tx.housekeepingTask.update({
          where: { id: upd.id },
          data: { status: upd.status },
        });
      }
      if (creates.length > 0) {
        await tx.housekeepingTask.createMany({
          data: creates.map((c) => ({
            roomId: c.roomId,
            status: c.status,
            priority: "normal",
          })),
        });
      }
    });

    const refreshed = await prisma.room.findMany({
      where: { isActive: true },
      include: {
        roomType: true,
        housekeepingTasks: {
          include: { assignee: { select: { name: true } } },
          orderBy: { updatedAt: "desc" },
          take: 1,
        },
      },
      orderBy: { number: "asc" },
    });

    return formatBoardTasks(refreshed);
  }

  return formatBoardTasks(rooms);
}

function formatBoardTasks(
  rooms: Array<{
    id: string;
    number: string;
    status: RoomStatus;
    roomType: { name: string };
    housekeepingTasks: Array<{
      id: string;
      status: HousekeepingStatus;
      priority: string;
      roomId: string;
      assigneeId: string | null;
      assignee: { name: string } | null;
      updatedAt: Date;
    }>;
  }>
): HousekeepingBoardTask[] {
  return rooms
    .filter((room) => BOARD_VISIBLE_ROOM_STATUSES.has(room.status) && room.housekeepingTasks[0])
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
    .map((room) => {
      const task = room.housekeepingTasks[0]!;
      return {
        id: task.id,
        status: task.status,
        priority: task.priority,
        roomId: room.id,
        roomNumber: room.number,
        roomTypeName: room.roomType.name,
        assigneeId: task.assigneeId,
        assigneeName: task.assignee?.name ?? null,
        updatedAt: task.updatedAt.toISOString(),
      };
    });
}
