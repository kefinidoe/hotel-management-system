import { prisma } from "@/lib/prisma";
import HousekeepingClient from "@/components/housekeeping/HousekeepingClient";
import { requirePageRole } from "@/lib/page-auth";
import { ROLE_GROUPS } from "@/lib/permissions";
import { getHousekeepingBoardTasks } from "@/lib/housekeeping";

export const dynamic = "force-dynamic";

export default async function HousekeepingPage() {
  await requirePageRole(ROLE_GROUPS.HOUSEKEEPING);

  const [initialTasks, staff] = await Promise.all([
    getHousekeepingBoardTasks(),
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true, role: true } }),
  ]);

  return <HousekeepingClient initialTasks={initialTasks} staff={staff} />;
}
