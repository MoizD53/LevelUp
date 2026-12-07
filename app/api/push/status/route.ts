import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/auth/server";
import {
  getVapidConfig,
  isOwnerPushSubscriptionActive,
  VapidConfigError,
} from "@/lib/notifications/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const owner = await requireOwnerSession(req);
  if (!owner) {
    return NextResponse.json(
      {
        activeInDb: false,
        error: "Owner authorization required. Sign out and sign back in as Owner.",
      },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    getVapidConfig();
    const body = await req.json().catch(() => ({}));
    const endpoint = String(body?.endpoint || "").trim();

    if (!endpoint) {
      return NextResponse.json(
        { activeInDb: false, error: "Missing subscription endpoint." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const activeInDb = await isOwnerPushSubscriptionActive(endpoint);
    return NextResponse.json(
      { activeInDb },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof VapidConfigError) {
      return NextResponse.json(
        { activeInDb: false, error: err.message },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("Push status check error:", err instanceof Error ? err.message : "Database error");
    return NextResponse.json(
      { activeInDb: false, error: "Failed to verify subscription status in database." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
