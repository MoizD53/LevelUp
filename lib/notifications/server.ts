import crypto from "crypto";
import * as webpush from "web-push";
import type { Client } from "@libsql/client";
import { getTursoClient } from "@/lib/turso/client";
import { formatClubTime } from "@/lib/timezone";
import type { OwnerNotificationRecord, TableKind } from "@/lib/types";

let schemaEnsured = false;

export async function ensureNotificationSchema(client?: Client): Promise<Client> {
  const db = client || (getTursoClient() as unknown as Client);
  if (schemaEnsured && !client) return db;

  await db.execute(`
    CREATE TABLE IF NOT EXISTS owner_notifications (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      event_type TEXT NOT NULL DEFAULT 'session_start',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      table_id TEXT,
      table_name TEXT,
      game_type TEXT,
      player_name TEXT,
      started_at TEXT,
      created_by TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, event_type)
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      owner_username TEXT NOT NULL DEFAULT 'Owner',
      user_agent TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS server_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_owner_notif_unread ON owner_notifications(is_read, created_at DESC)"
  );
  await db.execute(
    "CREATE INDEX IF NOT EXISTS idx_push_sub_active ON push_subscriptions(is_active)"
  );

  if (!client) schemaEnsured = true;
  return db;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export class VapidConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VapidConfigError";
  }
}

/**
 * Reads and strictly validates VAPID configuration exclusively from environment variables.
 * Never generates, caches across fallbacks, or reads VAPID keys from the database.
 */
export function getVapidConfig(): VapidConfig {
  const publicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
  const subject = (process.env.VAPID_SUBJECT || "").trim();

  const missing: string[] = [];
  if (!publicKey) missing.push("NEXT_PUBLIC_VAPID_PUBLIC_KEY");
  if (!privateKey) missing.push("VAPID_PRIVATE_KEY");
  if (!subject) missing.push("VAPID_SUBJECT");

  if (missing.length > 0) {
    throw new VapidConfigError(
      `Web Push is not configured on the server. Missing environment variable(s): ${missing.join(", ")}.`
    );
  }

  if (!subject.startsWith("mailto:") && !subject.startsWith("https://")) {
    throw new VapidConfigError(
      "Invalid VAPID_SUBJECT environment variable: must start with 'mailto:' or 'https://'."
    );
  }

  const pubBuf = Buffer.from(publicKey, "base64url");
  const privBuf = Buffer.from(privateKey, "base64url");

  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
    throw new VapidConfigError(
      "Invalid NEXT_PUBLIC_VAPID_PUBLIC_KEY: expected 65-byte uncompressed P-256 public key."
    );
  }
  if (privBuf.length !== 32) {
    throw new VapidConfigError(
      "Invalid VAPID_PRIVATE_KEY: expected 32-byte P-256 private key."
    );
  }

  try {
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.setPrivateKey(privBuf);
    const derivedPub = ecdh.getPublicKey(undefined, "uncompressed");
    if (!crypto.timingSafeEqual(derivedPub, pubBuf)) {
      throw new VapidConfigError(
        "VAPID key mismatch: NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY do not belong to the same key pair."
      );
    }
    webpush.setVapidDetails(subject, publicKey, privateKey);
  } catch (err) {
    if (err instanceof VapidConfigError) throw err;
    throw new VapidConfigError(
      `Invalid VAPID configuration: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  return { publicKey, privateKey, subject };
}

export interface SessionStartNotificationInput {
  sessionId: string;
  tableId: string;
  tableName: string;
  tableKind?: string;
  gameType?: string;
  playerName: string;
  durationChoice: string;
  durationMinutes?: number;
  rateSnapshot: number;
  startedAt: string;
  createdBy: string;
}

export function buildSessionStartNotificationContent(
  input: SessionStartNotificationInput
) {
  const gameLabel = input.gameType
    ? `${input.tableName} (${input.gameType})`
    : input.tableName;
  const startTimeIst = formatClubTime(input.startedAt);
  const slotLabel = input.durationMinutes
    ? `${input.durationMinutes}m`
    : input.durationChoice;

  return {
    id: `notif_start_${input.sessionId}`,
    title: `🟢 Match Started: ${gameLabel}`,
    body: `Player: ${input.playerName} · ${slotLabel} (₹${input.rateSnapshot}) · Started ${startTimeIst} IST by ${input.createdBy}`,
  };
}

/**
 * Persists a unique owner notification (deduplicated by session_id + event_type)
 * and sends Web Push notifications to all active authorized Owner subscriptions.
 */
export async function persistAndPushSessionStartNotification(
  input: SessionStartNotificationInput,
  options?: { client?: Client; sendPush?: boolean }
): Promise<{
  created: boolean;
  duplicate: boolean;
  notificationId: string;
  pushSent: number;
  pushFailed: number;
}> {
  const db = await ensureNotificationSchema(options?.client);
  const { id, title, body } = buildSessionStartNotificationContent(input);

  const insertRes = await db.execute({
    sql: `INSERT OR IGNORE INTO owner_notifications (
            id, session_id, event_type, title, body,
            table_id, table_name, game_type, player_name,
            started_at, created_by, is_read, created_at
          ) VALUES (?, ?, 'session_start', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    args: [
      id,
      input.sessionId,
      title,
      body,
      input.tableId,
      input.tableName,
      input.gameType || null,
      input.playerName,
      input.startedAt,
      input.createdBy || "manager",
      input.startedAt,
    ],
  });

  if (!insertRes.rowsAffected || insertRes.rowsAffected === 0) {
    return {
      created: false,
      duplicate: true,
      notificationId: id,
      pushSent: 0,
      pushFailed: 0,
    };
  }

  let pushSent = 0;
  let pushFailed = 0;

  if (options?.sendPush !== false) {
    const subsRes = await db.execute({
      sql: "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE is_active = 1",
      args: [],
    });

    if (subsRes.rows.length > 0) {
      try {
        getVapidConfig();
      } catch (cfgErr) {
        console.error(
          "Web Push aborted due to VAPID configuration error:",
          cfgErr instanceof Error ? cfgErr.message : String(cfgErr)
        );
        return {
          created: true,
          duplicate: false,
          notificationId: id,
          pushSent: 0,
          pushFailed: subsRes.rows.length,
        };
      }

      const payload = JSON.stringify({
        notificationId: id,
        sessionId: input.sessionId,
        title,
        body,
        tag: `session-start-${input.sessionId}`,
        url: `/tables?focus=${encodeURIComponent(input.tableId)}`,
        tableId: input.tableId,
        tableName: input.tableName,
        gameType: input.gameType || null,
        startedAt: input.startedAt,
      });

      const results = await Promise.allSettled(
        (subsRes.rows as any[]).map(async (sub) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: String(sub.endpoint),
                keys: {
                  p256dh: String(sub.p256dh),
                  auth: String(sub.auth),
                },
              },
              payload,
              { TTL: 86400 }
            );
            pushSent += 1;
          } catch (err: any) {
            pushFailed += 1;
            const statusCode = err?.statusCode;
            if (statusCode === 404 || statusCode === 410) {
              await db.execute({
                sql: "UPDATE push_subscriptions SET is_active = 0, updated_at = datetime('now') WHERE id = ?",
                args: [String(sub.id)],
              });
            }
            console.warn("Web Push delivery failed for subscription:", sub.id, statusCode || err?.message);
          }
        })
      );
      void results;
    }
  }

  return {
    created: true,
    duplicate: false,
    notificationId: id,
    pushSent,
    pushFailed,
  };
}

export interface StartFloorSessionServerParams {
  tableId: string;
  tableName: string;
  tableKind: TableKind;
  gameType?: string;
  playerName: string;
  phone?: string;
  playerCount?: number;
  durationChoice: "30m" | "1h";
  durationMinutes?: number;
  rateSnapshot: number;
  extraPlayerFee?: number;
  managerName?: string;
}

/**
 * Backend authoritative session starter:
 * 1. Guards table availability
 * 2. Inserts session & marks table playing & logs audit
 * 3. Persists unique owner notification & dispatches Web Push
 */
export async function startFloorSessionServer(
  params: StartFloorSessionServerParams,
  options?: { client?: Client; sendPush?: boolean }
): Promise<{
  success: boolean;
  sessionId?: string;
  notificationId?: string;
  pushSent?: number;
  error?: string;
}> {
  try {
    const db = await ensureNotificationSchema(options?.client);

    const checkTable = await db.execute({
      sql: "SELECT status FROM club_tables WHERE id = ?",
      args: [params.tableId],
    });
    if (checkTable.rows.length > 0 && checkTable.rows[0].status === "playing") {
      return { success: false, error: "Table is already occupied by an active match." };
    }

    const sessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();
    const pCount = params.playerCount && params.playerCount > 0 ? params.playerCount : 2;
    const durationMins =
      params.durationMinutes && params.durationMinutes > 0
        ? params.durationMinutes
        : params.durationChoice === "1h"
        ? 60
        : 30;
    const scheduledEndIso = new Date(Date.now() + durationMins * 60000).toISOString();
    const cleanPlayer = params.playerName.trim();
    const cleanManager = params.managerName?.trim() || "manager";

    await db.execute({
      sql: `INSERT INTO sessions (
              id, table_id, table_name, table_kind, game_type, customer_name, customer_phone, player_count, extra_player_fee,
              hourly_rate, rate_snapshot, started_at, scheduled_end_at, duration_choice, duration_minutes,
              table_amount, final_total, status, paid, payment_status, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, 'Unpaid', ?)`,
      args: [
        sessionId,
        params.tableId,
        params.tableName,
        params.tableKind,
        params.gameType || null,
        cleanPlayer,
        params.phone ? params.phone.trim() : null,
        pCount,
        params.extraPlayerFee || 0,
        params.rateSnapshot,
        params.rateSnapshot,
        nowIso,
        scheduledEndIso,
        params.durationChoice,
        durationMins,
        params.rateSnapshot,
        params.rateSnapshot,
        cleanManager,
      ],
    });

    await db.execute({
      sql: `UPDATE club_tables 
            SET status = 'playing', current_player = ?, current_phone = ?, player_count = ?,
                game_type = ?,
                session_started_at = ?, scheduled_end_at = ?, duration_choice = ?,
                current_session_id = ?, updated_at = datetime('now')
            WHERE id = ?`,
      args: [
        cleanPlayer,
        params.phone ? params.phone.trim() : null,
        pCount,
        params.gameType || null,
        nowIso,
        scheduledEndIso,
        params.durationChoice,
        sessionId,
        params.tableId,
      ],
    });

    await db.execute({
      sql: `INSERT INTO audit_logs (id, action, role, target_id, details) VALUES (?, ?, ?, ?, ?)`,
      args: [
        `audit_${Date.now()}`,
        "START_SESSION",
        "staff",
        params.tableId,
        JSON.stringify({
          sessionId,
          tableName: params.tableName,
          player: cleanPlayer,
          gameType: params.gameType,
          duration: params.durationChoice,
          price: params.rateSnapshot,
          manager: cleanManager,
        }),
      ],
    });

    // Persist owner notification in DB + dispatch Web Push immediately on server
    let notificationId: string | undefined;
    let pushSent = 0;
    try {
      const notifRes = await persistAndPushSessionStartNotification(
        {
          sessionId,
          tableId: params.tableId,
          tableName: params.tableName,
          tableKind: params.tableKind,
          gameType: params.gameType,
          playerName: cleanPlayer,
          durationChoice: params.durationChoice,
          durationMinutes: durationMins,
          rateSnapshot: params.rateSnapshot,
          startedAt: nowIso,
          createdBy: cleanManager,
        },
        { client: db, sendPush: options?.sendPush }
      );
      notificationId = notifRes.notificationId;
      pushSent = notifRes.pushSent;
    } catch (notifErr) {
      console.error("Failed to create/push owner notification:", notifErr);
    }

    return { success: true, sessionId, notificationId, pushSent };
  } catch (err) {
    console.error("Failed to start floor session on server:", err);
    return { success: false, error: String(err) };
  }
}

export async function getOwnerNotifications(
  options?: { client?: Client; limit?: number; unreadOnly?: boolean }
): Promise<{ notifications: OwnerNotificationRecord[]; unreadCount: number }> {
  const db = await ensureNotificationSchema(options?.client);
  const limit = options?.limit ?? 50;

  const [listRes, countRes] = await Promise.all([
    db.execute({
      sql: options?.unreadOnly
        ? `SELECT * FROM owner_notifications WHERE is_read = 0 ORDER BY created_at DESC LIMIT ?`
        : `SELECT * FROM owner_notifications ORDER BY is_read ASC, created_at DESC LIMIT ?`,
      args: [limit],
    }),
    db.execute({
      sql: "SELECT count(*) as cnt FROM owner_notifications WHERE is_read = 0",
      args: [],
    }),
  ]);

  const notifications: OwnerNotificationRecord[] = (listRes.rows as any[]).map(
    (r) => ({
      id: String(r.id),
      session_id: String(r.session_id),
      event_type: String(r.event_type || "session_start"),
      title: String(r.title),
      body: String(r.body),
      table_id: r.table_id ? String(r.table_id) : undefined,
      table_name: r.table_name ? String(r.table_name) : undefined,
      game_type: r.game_type ? String(r.game_type) : undefined,
      player_name: r.player_name ? String(r.player_name) : undefined,
      started_at: r.started_at ? String(r.started_at) : undefined,
      created_by: r.created_by ? String(r.created_by) : undefined,
      is_read: Boolean(r.is_read),
      read_at: r.read_at ? String(r.read_at) : undefined,
      created_at: String(r.created_at),
    })
  );

  const unreadCount = Number((countRes.rows[0] as any)?.cnt || 0);
  return { notifications, unreadCount };
}

export async function markOwnerNotificationsRead(
  params: { ids?: string[]; all?: boolean },
  client?: Client
): Promise<{ updated: number }> {
  const db = await ensureNotificationSchema(client);

  if (params.all) {
    const res = await db.execute({
      sql: "UPDATE owner_notifications SET is_read = 1, read_at = datetime('now') WHERE is_read = 0",
      args: [],
    });
    return { updated: Number(res.rowsAffected || 0) };
  }

  const ids = (params.ids || []).filter(Boolean);
  if (ids.length === 0) return { updated: 0 };

  const placeholders = ids.map(() => "?").join(", ");
  const res = await db.execute({
    sql: `UPDATE owner_notifications SET is_read = 1, read_at = datetime('now') WHERE id IN (${placeholders}) AND is_read = 0`,
    args: ids,
  });
  return { updated: Number(res.rowsAffected || 0) };
}

export async function upsertOwnerPushSubscription(
  params: {
    endpoint: string;
    p256dh: string;
    auth: string;
    ownerUsername: string;
    userAgent?: string;
  },
  client?: Client
): Promise<{ id: string; verified: boolean }> {
  const db = await ensureNotificationSchema(client);
  const id = `sub_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  await db.execute({
    sql: `INSERT INTO push_subscriptions (
            id, endpoint, p256dh, auth, owner_username, user_agent, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, datetime('now'), datetime('now'))
          ON CONFLICT(endpoint) DO UPDATE SET
            p256dh = excluded.p256dh,
            auth = excluded.auth,
            owner_username = excluded.owner_username,
            user_agent = COALESCE(excluded.user_agent, push_subscriptions.user_agent),
            is_active = 1,
            updated_at = datetime('now')`,
    args: [
      id,
      params.endpoint,
      params.p256dh,
      params.auth,
      params.ownerUsername || "Owner",
      params.userAgent || null,
    ],
  });

  // Read-back confirmation: DB is the source of truth
  const verify = await db.execute({
    sql: "SELECT id FROM push_subscriptions WHERE endpoint = ? AND is_active = 1 LIMIT 1",
    args: [params.endpoint],
  });

  if (verify.rows.length === 0) {
    throw new Error("Push subscription persistence could not be verified in database.");
  }

  return { id: String(verify.rows[0].id), verified: true };
}

export async function isOwnerPushSubscriptionActive(
  endpoint: string,
  client?: Client
): Promise<boolean> {
  const db = await ensureNotificationSchema(client);
  const res = await db.execute({
    sql: "SELECT id FROM push_subscriptions WHERE endpoint = ? AND is_active = 1 LIMIT 1",
    args: [endpoint],
  });
  return res.rows.length > 0;
}

export interface TestPushDeliveryResult {
  subscriptionId: string;
  ownerUsername: string;
  provider: "FCM" | "Mozilla" | "WNS" | "Apple" | "Other";
  status: "sent" | "failed";
  httpStatus?: number;
  deactivated?: boolean;
  error?: string;
}

function classifyPushProvider(endpoint: string): TestPushDeliveryResult["provider"] {
  if (endpoint.startsWith("https://fcm.googleapis.com/")) return "FCM";
  if (endpoint.startsWith("https://updates.push.services.mozilla.com/")) return "Mozilla";
  if (/^https:\/\/wns\d*\.notify\.windows\.com\//.test(endpoint)) return "WNS";
  if (endpoint.startsWith("https://web.push.apple.com/")) return "Apple";
  return "Other";
}

function sanitizePushErrorMessage(err: any): string {
  const raw = String(err?.body || err?.message || "Push delivery failed");
  return raw.replace(/https?:\/\/\S+/gi, "[redacted-endpoint]").slice(0, 200);
}

/**
 * Sends a real Web Push delivery test to all active authorized Owner subscriptions
 * using the configured production VAPID keys.
 * Does NOT create sessions, bookings, payments, expenses, or owner_notifications rows.
 */
export async function sendOwnerTestPush(client?: Client): Promise<{
  totalActiveSubscriptions: number;
  sentCount: number;
  failedCount: number;
  results: TestPushDeliveryResult[];
}> {
  // Validates VAPID configuration strictly from environment variables
  getVapidConfig();

  const db = await ensureNotificationSchema(client);
  const subsRes = await db.execute({
    sql: "SELECT id, endpoint, p256dh, auth, owner_username FROM push_subscriptions WHERE is_active = 1 ORDER BY updated_at DESC",
    args: [],
  });

  if (subsRes.rows.length === 0) {
    return {
      totalActiveSubscriptions: 0,
      sentCount: 0,
      failedCount: 0,
      results: [],
    };
  }

  const nowIso = new Date().toISOString();
  const timeIst = formatClubTime(nowIso);
  const payload = JSON.stringify({
    title: "Level Up — Push Delivery Test",
    body: `Real Web Push verified at ${timeIst} IST. No session or financial records were created.`,
    tag: `levelup-push-test-${Date.now()}`,
    url: "/tables",
    timestamp: Date.now(),
  });

  const results: TestPushDeliveryResult[] = [];
  let sentCount = 0;
  let failedCount = 0;

  await Promise.allSettled(
    (subsRes.rows as any[]).map(async (sub) => {
      const subId = String(sub.id);
      const endpoint = String(sub.endpoint);
      const ownerUsername = String(sub.owner_username || "Owner");
      const provider = classifyPushProvider(endpoint);

      try {
        const pushRes = await webpush.sendNotification(
          {
            endpoint,
            keys: {
              p256dh: String(sub.p256dh),
              auth: String(sub.auth),
            },
          },
          payload,
          { TTL: 300 }
        );
        sentCount += 1;
        results.push({
          subscriptionId: subId,
          ownerUsername,
          provider,
          status: "sent",
          httpStatus: pushRes?.statusCode ?? 201,
        });
      } catch (err: any) {
        failedCount += 1;
        const statusCode = typeof err?.statusCode === "number" ? err.statusCode : undefined;
        let deactivated = false;
        if (statusCode === 404 || statusCode === 410) {
          await db.execute({
            sql: "UPDATE push_subscriptions SET is_active = 0, updated_at = datetime('now') WHERE id = ?",
            args: [subId],
          });
          deactivated = true;
        }
        results.push({
          subscriptionId: subId,
          ownerUsername,
          provider,
          status: "failed",
          httpStatus: statusCode,
          deactivated,
          error: sanitizePushErrorMessage(err),
        });
      }
    })
  );

  return {
    totalActiveSubscriptions: subsRes.rows.length,
    sentCount,
    failedCount,
    results,
  };
}

export async function deactivateOwnerPushSubscription(
  endpoint: string,
  client?: Client
): Promise<void> {
  const db = await ensureNotificationSchema(client);
  await db.execute({
    sql: "UPDATE push_subscriptions SET is_active = 0, updated_at = datetime('now') WHERE endpoint = ?",
    args: [endpoint],
  });
}
