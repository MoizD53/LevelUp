import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/auth/server";
import {
  deactivateOwnerPushSubscription,
  getVapidConfig,
  upsertOwnerPushSubscription,
  VapidConfigError,
} from "@/lib/notifications/server";

export async function POST(req: Request) {
  const owner = await requireOwnerSession(req);
  if (!owner) {
    return NextResponse.json(
      {
        success: false,
        error: "Unauthorized: Only authorized Owner accounts can subscribe to Owner push alerts.",
      },
      { status: 403 }
    );
  }

  try {
    // Ensure server VAPID keys are strictly configured and valid before accepting subscriptions
    getVapidConfig();

    const body = await req.json();
    const sub = body?.subscription || body;
    const endpoint = String(sub?.endpoint || "").trim();
    const p256dh = String(sub?.keys?.p256dh || "").trim();
    const auth = String(sub?.keys?.auth || "").trim();

    if (!endpoint || !p256dh || !auth) {
      return NextResponse.json(
        { success: false, error: "Invalid Web Push subscription payload (missing endpoint or keys)." },
        { status: 400 }
      );
    }

    const res = await upsertOwnerPushSubscription({
      endpoint,
      p256dh,
      auth,
      ownerUsername: owner.username,
      userAgent: req.headers.get("user-agent") || undefined,
    });

    return NextResponse.json({ success: true, id: res.id, verified: res.verified });
  } catch (err) {
    if (err instanceof VapidConfigError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: 500 }
      );
    }
    console.error("Push subscribe error:", err instanceof Error ? err.message : "Database error");
    return NextResponse.json(
      { success: false, error: "Failed to persist push subscription in database." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  const owner = await requireOwnerSession(req);
  if (!owner) {
    return NextResponse.json(
      { success: false, error: "Unauthorized: Owner access required." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const endpoint = String(body?.endpoint || "").trim();
    if (!endpoint) {
      return NextResponse.json(
        { success: false, error: "Missing subscription endpoint." },
        { status: 400 }
      );
    }

    await deactivateOwnerPushSubscription(endpoint);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Push unsubscribe error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to remove push subscription." },
      { status: 500 }
    );
  }
}
