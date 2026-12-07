import { NextResponse } from "next/server";
import { getServerSessionUser } from "@/lib/auth/server";
import { startFloorSessionServer } from "@/lib/notifications/server";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const sessionUser = await getServerSessionUser(req);

    if (!body?.tableId || !body?.tableName || !body?.playerName) {
      return NextResponse.json(
        { success: false, error: "Missing required session fields." },
        { status: 400 }
      );
    }

    const result = await startFloorSessionServer({
      tableId: String(body.tableId),
      tableName: String(body.tableName),
      tableKind: body.tableKind || "Snooker",
      gameType: body.gameType ? String(body.gameType) : undefined,
      playerName: String(body.playerName),
      phone: body.phone ? String(body.phone) : undefined,
      playerCount: body.playerCount != null ? Number(body.playerCount) : undefined,
      durationChoice: body.durationChoice === "1h" ? "1h" : "30m",
      durationMinutes: body.durationMinutes != null ? Number(body.durationMinutes) : undefined,
      rateSnapshot: Number(body.rateSnapshot || 0),
      extraPlayerFee: body.extraPlayerFee != null ? Number(body.extraPlayerFee) : 0,
      managerName: sessionUser?.username || (body.managerName ? String(body.managerName) : "manager"),
    });

    if (!result.success) {
      return NextResponse.json(result, { status: 409 });
    }

    return NextResponse.json(result);
  } catch (err) {
    console.error("API /api/sessions/start error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to start floor session." },
      { status: 500 }
    );
  }
}
