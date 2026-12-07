import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/auth/server";
import { getOwnerNotifications } from "@/lib/notifications/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const owner = await requireOwnerSession(req);
  if (!owner) {
    return NextResponse.json(
      { error: "Unauthorized: Owner access required." },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const unreadOnly = searchParams.get("unreadOnly") === "1";
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 50)));
    const data = await getOwnerNotifications({ unreadOnly, limit });
    return NextResponse.json(data);
  } catch (err) {
    console.error("Failed to fetch owner notifications:", err);
    return NextResponse.json(
      { error: "Failed to fetch notifications." },
      { status: 500 }
    );
  }
}
