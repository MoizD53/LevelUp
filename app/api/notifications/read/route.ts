import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/auth/server";
import { markOwnerNotificationsRead } from "@/lib/notifications/server";

export async function POST(req: Request) {
  const owner = await requireOwnerSession(req);
  if (!owner) {
    return NextResponse.json(
      { error: "Unauthorized: Owner access required." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const res = await markOwnerNotificationsRead({
      ids: Array.isArray(body?.ids) ? body.ids.map(String) : undefined,
      all: Boolean(body?.all),
    });
    return NextResponse.json({ success: true, updated: res.updated });
  } catch (err) {
    console.error("Failed to mark notifications read:", err);
    return NextResponse.json(
      { error: "Failed to update notifications." },
      { status: 500 }
    );
  }
}
