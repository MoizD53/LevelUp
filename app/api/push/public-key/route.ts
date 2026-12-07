import { NextResponse } from "next/server";
import { getVapidConfig, VapidConfigError } from "@/lib/notifications/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const vapid = getVapidConfig();
    return NextResponse.json(
      { configured: true, publicKey: vapid.publicKey },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    const message =
      err instanceof VapidConfigError
        ? err.message
        : "Web Push configuration error on server.";
    console.error("VAPID public key error:", message);
    return NextResponse.json(
      { configured: false, error: message },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
