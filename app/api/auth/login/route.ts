import { NextResponse } from "next/server";
import {
  AUTH_COOKIE_NAME,
  signSessionToken,
  validateCredentials,
} from "@/lib/auth/server";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const user = validateCredentials(body?.username || "", body?.password || "");
    if (!user) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid credentials. Please verify your username and password.",
        },
        { status: 401 }
      );
    }

    const token = await signSessionToken(user);
    const res = NextResponse.json({ success: true, user });
    res.cookies.set(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });
    return res;
  } catch (err) {
    console.error("Login error:", err);
    return NextResponse.json(
      { success: false, error: "Authentication request failed." },
      { status: 500 }
    );
  }
}
