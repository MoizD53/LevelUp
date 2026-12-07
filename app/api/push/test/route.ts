import { NextResponse } from "next/server";
import { requireOwnerSession } from "@/lib/auth/server";
import { sendOwnerTestPush, VapidConfigError } from "@/lib/notifications/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const owner = await requireOwnerSession(req);
  if (!owner) {
    return NextResponse.json(
      {
        success: false,
        error: "Unauthorized: Only authorized Owner accounts can send test push notifications.",
      },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const result = await sendOwnerTestPush();
    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof VapidConfigError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error(
      "Owner test push error:",
      err instanceof Error ? err.message : "Unknown error"
    );
    return NextResponse.json(
      { success: false, error: "Failed to dispatch test push notifications." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
