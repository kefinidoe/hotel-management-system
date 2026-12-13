import { NextResponse } from "next/server";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { getHousekeepingBoardTasks } from "@/lib/housekeeping";

export async function GET() {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;
  const forbidden = requireRole(auth, ROLE_GROUPS.HOUSEKEEPING);
  if (forbidden) return forbidden;

  const tasks = await getHousekeepingBoardTasks();
  return NextResponse.json(tasks);
}
