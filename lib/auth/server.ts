import crypto from "crypto";
import { cookies } from "next/headers";
import type { Client } from "@libsql/client";
import { getTursoClient } from "@/lib/turso/client";
import type { UserRole } from "@/lib/types";

export const AUTH_COOKIE_NAME = "levelup_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface ServerAuthUser {
  username: string;
  role: UserRole;
  title: string;
}

interface SessionPayload extends ServerAuthUser {
  exp: number;
}

let cachedAuthSecret: string | null = null;

/**
 * Resolves HMAC signing secret: prefers AUTH_SECRET env var,
 * falling back to a server-only persisted secret in server_config.
 */
export async function getAuthSecret(client?: Client): Promise<string> {
  if (process.env.AUTH_SECRET) {
    return process.env.AUTH_SECRET;
  }
  if (cachedAuthSecret) {
    return cachedAuthSecret;
  }

  const db = client || (getTursoClient() as unknown as Client);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS server_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const existing = await db.execute({
    sql: "SELECT value FROM server_config WHERE key = 'auth_secret' LIMIT 1",
    args: [],
  });
  if (existing.rows.length > 0 && existing.rows[0].value) {
    cachedAuthSecret = String(existing.rows[0].value);
    return cachedAuthSecret;
  }

  const generated = crypto.randomBytes(32).toString("hex");
  await db.execute({
    sql: "INSERT OR IGNORE INTO server_config (key, value) VALUES ('auth_secret', ?)",
    args: [generated],
  });
  const finalRow = await db.execute({
    sql: "SELECT value FROM server_config WHERE key = 'auth_secret' LIMIT 1",
    args: [],
  });
  cachedAuthSecret = String(finalRow.rows[0]?.value || generated);
  return cachedAuthSecret;
}

export function validateCredentials(
  usernameInput: string,
  passwordInput: string
): ServerAuthUser | null {
  const username = (usernameInput || "").trim().toLowerCase();
  const password = (passwordInput || "").trim();

  if (
    (username === "manager" || username === "staff") &&
    (password === "123@Manager" || password === "123@manager" || password === "manager@123")
  ) {
    return {
      username: "Manager",
      role: "staff",
      title: "Manager",
    };
  }

  if (
    username === "owner" &&
    (password === "Owner@123" || password === "owner@123")
  ) {
    return {
      username: "Owner",
      role: "owner",
      title: "Owner",
    };
  }

  return null;
}

export async function signSessionToken(
  user: ServerAuthUser,
  client?: Client
): Promise<string> {
  const secret = await getAuthSecret(client);
  const payload: SessionPayload = {
    username: user.username,
    role: user.role,
    title: user.title,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export async function verifySessionToken(
  token: string | undefined | null,
  client?: Client
): Promise<ServerAuthUser | null> {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".", 2);
  if (!data || !sig) return null;

  const secret = await getAuthSecret(client);
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(data)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(data, "base64url").toString("utf8")
    ) as SessionPayload;
    if (!decoded || typeof decoded.exp !== "number" || Date.now() > decoded.exp) {
      return null;
    }
    if (decoded.role !== "owner" && decoded.role !== "staff") {
      return null;
    }
    return {
      username: decoded.username,
      role: decoded.role,
      title: decoded.title,
    };
  } catch {
    return null;
  }
}

export async function getServerSessionUser(
  req?: Request,
  client?: Client
): Promise<ServerAuthUser | null> {
  let token: string | undefined;

  if (req) {
    const cookieHeader = req.headers.get("cookie") || "";
    const match = cookieHeader
      .split(";")
      .map((p) => p.trim())
      .find((p) => p.startsWith(`${AUTH_COOKIE_NAME}=`));
    if (match) {
      token = decodeURIComponent(match.slice(AUTH_COOKIE_NAME.length + 1));
    }
  } else {
    try {
      const store = cookies();
      token = store.get(AUTH_COOKIE_NAME)?.value;
    } catch {
      token = undefined;
    }
  }

  return verifySessionToken(token, client);
}

export async function requireOwnerSession(
  req?: Request,
  client?: Client
): Promise<ServerAuthUser | null> {
  const user = await getServerSessionUser(req, client);
  if (!user || user.role !== "owner") return null;
  return user;
}
