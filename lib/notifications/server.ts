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

let cachedVapid: VapidConfig | null = null;

export async function getVapidConfig(client?: Client): Promise<VapidConfig> {
  const envPublic =
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY;
  const envPrivate = process.env.VAPID_PRIVATE_KEY;
  const envSubject = process.env.VAPID_SUBJECT || "mailto:owner@levelupclub.in";

  if (envPublic && envPrivate) {
    return {
      publicKey: envPublic,
      privateKey: envPrivate,
      subject: envSubject,
    };
  }

  if (cachedVapid && !client) {
    return cachedVapid;
  }

  const db = await ensureNotificationSchema(client);
  const res = await db.execute({
    sql: "SELECT key, value FROM server_config WHERE key IN ('vapid_public_key', 'vapid_private_key')",
    args: [],
  });

  const map = new Map<string, string>();
  for (const row of res.rows as any[]) {
    map.set(String(row.key), String(row.value));
  }

  if (map.has("vapid_public_key") && map.has("vapid_private_key")) {
    const cfg = {
      publicKey: map.get("vapid_public_key")!,
      privateKey: map.get("vapid_private_key")!,
      subject: envSubject,
    };
    if (!client) cachedVapid = cfg;
    return cfg;
  }

  const generated = webpush.generateVAPIDKeys();
  await db.execute({
    sql: "INSERT OR IGNORE INTO server_config (key, value) VALUES ('vapid_public_key', ?)",
    args: [generated.publicKey],
  });
  await db.execute({
    sql: "INSERT OR IGNORE INTO server_config (key, value) VALUES ('vapid_private_key', ?)",
    args: [generated.privateKey],
  });

  const verify = await db.execute({
    sql: "SELECT key, value FROM server_config WHERE key IN ('vapid_public_key', 'vapid_private_key')",
    args: [],
  });
  const finalMap = new Map<string, string>();
  for (const row of verify.rows as any[]) {
    finalMap.set(String(row.key), String(row.value));
  }

  const cfg = {
    publicKey: finalMap.get("vapid_public_key") || generated.publicKey,
    privateKey: finalMap.get("vapid_private_key") || generated.privateKey,
    subject: envSubject,
  };
  if (!client) cachedVapid = cfg;
  return cfg;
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
      const vapid = await getVapidConfig(db);
      webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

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
): Promise<{ id: string }> {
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

  return { id };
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
