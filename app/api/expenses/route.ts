import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createNotification } from "@/lib/notifications";
import { requireAuth, requireRole, ROLE_GROUPS } from "@/lib/authz";
import { parseMoney } from "@/lib/billing";

export async function GET() {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.ALL_STAFF);
  if (forbidden) return forbidden;

  const expenses = await prisma.expense.findMany({
    include: { requestedBy: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return NextResponse.json(
    expenses.map((e) => ({
      id: e.id,
      category: e.category,
      description: e.description,
      amount: Number(e.amount),
      paymentMethod: e.paymentMethod,
      supplier: e.supplier,
      reference: e.reference,
      status: e.status,
      requestedByName: e.requestedBy.name,
      createdAt: e.createdAt,
    }))
  );
}

// Every expense starts as PENDING_APPROVAL, regardless of who submits it or
// what status they might try to pass in. Only an ADMIN/MANAGER approving it
// (see PATCH in [id]/route.ts) can move it to APPROVED or REJECTED -- an
// expense log nobody has to approve isn't really a control, it's a diary.
export async function POST(req: Request) {
  const auth = await requireAuth();
  if (auth instanceof NextResponse) return auth;

  const forbidden = requireRole(auth, ROLE_GROUPS.ALL_STAFF);
  if (forbidden) return forbidden;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const category = typeof body.category === "string" ? body.category.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const paymentMethod = typeof body.paymentMethod === "string" ? body.paymentMethod.trim() : "";
  const supplier = typeof body.supplier === "string" && body.supplier.trim() ? body.supplier.trim().slice(0, 150) : null;
  const reference = typeof body.reference === "string" && body.reference.trim() ? body.reference.trim().slice(0, 150) : null;

  if (!category || !description || !paymentMethod) {
    return NextResponse.json(
      { error: "Category, description, amount, and payment method are required." },
      { status: 400 }
    );
  }

  let amount: number;
  try {
    amount = parseMoney(body.amount, "Amount");
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Amount is invalid." },
      { status: 400 }
    );
  }

  const expense = await prisma.expense.create({
    data: {
      category: category.slice(0, 100),
      description: description.slice(0, 500),
      amount,
      paymentMethod: paymentMethod.slice(0, 100),
      supplier,
      reference,
      status: "PENDING_APPROVAL",
      requestedById: auth.user.id,
    },
  });

  await createNotification("New Expense Request", `${auth.user.name} submitted an expense for ${category}: KSh ${amount.toLocaleString()}`);
  return NextResponse.json(expense, { status: 201 });
}
