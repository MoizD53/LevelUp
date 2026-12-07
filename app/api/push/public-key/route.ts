import { NextResponse } from "next/server";
import { getVapidConfig } from "@/lib/notifications/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const vapid = await getVapidConfig();
    return NextResponse.json({ publicKey: vapid.publicKey });
  } catch (err) {
    console.error("Failed to retrieve VAPID public key:", err);
    return NextResponse.json(
      { error: "Push configuration unavailable" },
      { status: 500 }
    );
  }
}
