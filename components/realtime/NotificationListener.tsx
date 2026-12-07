"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleDot, X, ArrowUpRight, AlertCircle, Volume2, Sliders } from "lucide-react";
import { playChime, startContinuousAlarm, stopContinuousAlarm } from "@/lib/notifications/audio";
import {
  showLocalNativeNotification,
  syncOwnerPushSubscription,
} from "@/lib/notifications/push-service";
import { useAuth } from "@/lib/auth/AuthContext";
import { getTursoClient } from "@/lib/turso/client";
import type { FloorNotification, OwnerNotificationRecord } from "@/lib/types";

// Module-level deduplication cache (prevents duplicate chimes/toasts per notification ID)
const notifiedEventIds = new Set<string>();

const getStoredAlertedIds = (): Set<string> => {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = sessionStorage.getItem("levelup_alerted_session_starts");
    if (raw) {
      return new Set(JSON.parse(raw));
    }
  } catch {}
  return new Set();
};

const saveAlertedId = (id: string) => {
  if (typeof window === "undefined") return;
  try {
    const raw = sessionStorage.getItem("levelup_alerted_session_starts");
    const arr: string[] = raw ? JSON.parse(raw) : [];
    if (!arr.includes(id)) {
      arr.push(id);
      if (arr.length > 200) arr.shift();
      sessionStorage.setItem("levelup_alerted_session_starts", JSON.stringify(arr));
    }
  } catch {}
};

export function NotificationListener() {
  const router = useRouter();
  const { isOwner } = useAuth();
  const [mounted, setMounted] = useState(false);
  const [activeToast, setActiveToast] = useState<FloorNotification | null>(null);
  const toastTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const [timeUpAlarm, setTimeUpAlarm] = useState<{
    id: string;
    tableName: string;
    customerName: string;
    tableId: string;
  } | null>(null);

  const alertedSessionIdsRef = useRef<Set<string>>(getStoredAlertedIds());
  const rungTimeUpSessionIdsRef = useRef<Set<string>>(new Set());
  const initialOwnerSyncDoneRef = useRef(false);

  useEffect(() => {
    setMounted(true);
    return () => {
      stopContinuousAlarm();
    };
  }, []);

  const handleDismissTimeUpAlarm = () => {
    stopContinuousAlarm();
    setTimeUpAlarm(null);
  };

  const handleManageFromAlarm = (tableId: string) => {
    stopContinuousAlarm();
    setTimeUpAlarm(null);
    router.push(`/tables?focus=${tableId}`);
  };

  const triggerFloorAlert = (
    notif: FloorNotification,
    isTimeUpRinging = false,
    options?: { skipNativeNotification?: boolean }
  ) => {
    if (notifiedEventIds.has(notif.id)) return;
    notifiedEventIds.add(notif.id);

    if (isTimeUpRinging || notif.type === "session_end") {
      startContinuousAlarm();
    } else {
      playChime(notif.type === "session_start" ? "session_start" : "alert");
    }

    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(
          isTimeUpRinging ? [400, 150, 400, 150, 600] : [250, 100, 250, 100, 300]
        );
      } catch {}
    }

    if (!options?.skipNativeNotification) {
      showLocalNativeNotification({
        title: notif.title,
        body: notif.body,
        tag: notif.id,
        url: notif.table_id ? `/tables?focus=${notif.table_id}` : "/tables",
      });
    }

    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setActiveToast(notif);
    toastTimeoutRef.current = setTimeout(() => {
      setActiveToast(null);
    }, 8000);

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update", { detail: notif }));
    }
  };

  // Owner-only: sync Web Push subscription & poll persisted backend owner_notifications
  useEffect(() => {
    if (!mounted || !isOwner) return;
    let isCancelled = false;
    initialOwnerSyncDoneRef.current = false;

    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
      syncOwnerPushSubscription().then((res) => {
        window.dispatchEvent(new CustomEvent("levelup_push_sync_status", { detail: res }));
      });
    }

    const fetchOwnerNotifications = async () => {
      if (isCancelled) return;
      try {
        const res = await fetch("/api/notifications?limit=30", { cache: "no-store" });
        if (!res.ok || isCancelled) return;

        const data = (await res.json()) as {
          notifications: OwnerNotificationRecord[];
          unreadCount: number;
        };

        window.dispatchEvent(
          new CustomEvent("levelup_owner_notifications_data", { detail: data })
        );

        const unread = (data.notifications || []).filter((n) => !n.is_read);
        const freshUnread = unread.filter(
          (n) => !notifiedEventIds.has(n.id) && !alertedSessionIdsRef.current.has(n.session_id)
        );

        if (!initialOwnerSyncDoneRef.current) {
          initialOwnerSyncDoneRef.current = true;
          // Reopened dashboard: display unread notifications without dropping older ones
          if (freshUnread.length === 1) {
            const latest = freshUnread[0];
            alertedSessionIdsRef.current.add(latest.session_id);
            saveAlertedId(latest.session_id);
            triggerFloorAlert(
              {
                id: latest.id,
                title: latest.title,
                body: latest.body,
                table_id: latest.table_id,
                table_name: latest.table_name,
                type: "session_start",
                timestamp: new Date(latest.started_at || latest.created_at).getTime(),
                read: false,
              },
              false,
              { skipNativeNotification: true }
            );
          } else if (freshUnread.length > 1) {
            freshUnread.forEach((n) => {
              notifiedEventIds.add(n.id);
              alertedSessionIdsRef.current.add(n.session_id);
              saveAlertedId(n.session_id);
            });
            const latest = freshUnread[0];
            playChime("session_start");
            if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
            setActiveToast({
              id: `unread-summary-${latest.id}`,
              title: `🔔 ${unread.length} Unread Match Notifications`,
              body: `Latest: ${latest.title} — ${latest.body}`,
              table_id: latest.table_id,
              table_name: latest.table_name,
              type: "session_start",
              timestamp: Date.now(),
              read: false,
            });
            toastTimeoutRef.current = setTimeout(() => setActiveToast(null), 9000);
          }
          return;
        }

        // Live updates while Owner dashboard is open
        for (const n of freshUnread) {
          alertedSessionIdsRef.current.add(n.session_id);
          saveAlertedId(n.session_id);
          triggerFloorAlert(
            {
              id: n.id,
              title: n.title,
              body: n.body,
              table_id: n.table_id,
              table_name: n.table_name,
              type: "session_start",
              timestamp: new Date(n.started_at || n.created_at).getTime(),
              read: false,
            },
            false,
            // Only show local native OS notification if tab is hidden and push isn't already covering it,
            // or use same tag `session-start-${session_id}` so browser deduplicates cleanly.
            { skipNativeNotification: document.visibilityState === "visible" }
          );
        }
      } catch {
        // Silent catch for transient network errors
      }
    };

    fetchOwnerNotifications();
    const interval = setInterval(fetchOwnerNotifications, 2500);
    const onRefresh = () => fetchOwnerNotifications();
    window.addEventListener("levelup_owner_notifications_updated", onRefresh);
    window.addEventListener("levelup_floor_update", onRefresh);

    return () => {
      isCancelled = true;
      clearInterval(interval);
      window.removeEventListener("levelup_owner_notifications_updated", onRefresh);
      window.removeEventListener("levelup_floor_update", onRefresh);
    };
  }, [mounted, isOwner]);

  // Active session Time-Up alarm watcher (for floor operations & owner)
  useEffect(() => {
    if (!mounted) return;
    let isCancelled = false;

    const checkTimeUpSessions = async () => {
      if (isCancelled) return;
      try {
        const client = getTursoClient();
        const res = await client.execute({
          sql: `SELECT id, table_id, table_name, customer_name, scheduled_end_at
                FROM sessions
                WHERE status = 'active' AND scheduled_end_at IS NOT NULL
                ORDER BY started_at DESC LIMIT 10`,
        });

        if (isCancelled) return;
        const nowMs = Date.now();

        for (const s of (res.rows || []) as any[]) {
          const sessId = String(s.id);
          const tableName = String(s.table_name || "Table");
          const customerName = String(s.customer_name || "Player");
          const endMs = new Date(String(s.scheduled_end_at)).getTime();
          const timeSinceEndMs = nowMs - endMs;

          if (nowMs >= endMs && !rungTimeUpSessionIdsRef.current.has(sessId)) {
            rungTimeUpSessionIdsRef.current.add(sessId);
            if (timeSinceEndMs <= 300000) {
              startContinuousAlarm();
              setTimeUpAlarm({
                id: sessId,
                tableName,
                customerName,
                tableId: String(s.table_id),
              });

              triggerFloorAlert(
                {
                  id: `time-up-alarm-${sessId}`,
                  title: `⏰ TIME UP: ${tableName}`,
                  body: `Match time expired for ${customerName}. Collect payment or extend now!`,
                  table_id: String(s.table_id),
                  table_name: tableName,
                  type: "session_end",
                  timestamp: Date.now(),
                  read: false,
                },
                true
              );
            }
          }
        }
      } catch {
        // Silent catch for network hiccups
      }
    };

    checkTimeUpSessions();
    const interval = setInterval(checkTimeUpSessions, 2000);
    return () => {
      isCancelled = true;
      clearInterval(interval);
    };
  }, [mounted]);

  // Local BroadcastChannel & window event listeners for non-session-start floor alerts (e.g. void/udhar)
  useEffect(() => {
    if (!mounted || typeof window === "undefined") return;

    let bc: BroadcastChannel | null = null;
    try {
      if ("BroadcastChannel" in window) {
        bc = new BroadcastChannel("levelup_floor_sync");
        bc.onmessage = (event) => {
          if (event.data?.type === "TRIGGER_FLOOR_ALERT" && isOwner) {
            const notif = event.data.notif as FloorNotification | undefined;
            if (notif) {
              triggerFloorAlert(notif, event.data.isTimeUp);
            }
          }
        };
      }
    } catch {}

    const handleLocalTrigger = (e: Event) => {
      const customEvent = e as CustomEvent<FloorNotification>;
      if (customEvent.detail && isOwner) {
        triggerFloorAlert(customEvent.detail);
      }
    };

    window.addEventListener("levelup_trigger_notif", handleLocalTrigger);
    return () => {
      if (bc) bc.close();
      window.removeEventListener("levelup_trigger_notif", handleLocalTrigger);
    };
  }, [mounted, isOwner]);

  if (!mounted) return null;

  const isAlarm = activeToast?.title.includes("TIME UP");

  return (
    <>
      {/* 1. Time-Up Loud Ringing Alarm Modal with "OK" Button */}
      {timeUpAlarm && (
        <div
          className="modal-overlay"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.88)",
            backdropFilter: "blur(10px)",
            zIndex: 100000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
            animation: "fadeIn 0.2s ease-out",
          }}
        >
          <div
            className="glass-card modal-sheet"
            style={{
              width: "100%",
              maxWidth: 420,
              background: "var(--bg-surface-raised)",
              border: "2px solid rgba(245, 158, 11, 0.8)",
              borderRadius: "var(--r-md)",
              padding: "24px 20px",
              boxShadow: "0 0 50px rgba(245, 158, 11, 0.4), 0 24px 60px rgba(0, 0, 0, 0.95)",
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 16,
            }}
          >
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: "50%",
                background: "rgba(245, 158, 11, 0.2)",
                border: "2px solid rgba(245, 158, 11, 0.6)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--amber)",
                animation: "pulse 1.2s infinite",
              }}
            >
              <Volume2 size={32} />
            </div>

            <div>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  letterSpacing: "0.12em",
                  color: "var(--amber)",
                  textTransform: "uppercase",
                  marginBottom: 4,
                }}
              >
                Match Time Expired
              </div>
              <h2
                style={{
                  fontSize: 22,
                  fontWeight: 800,
                  color: "#FFFFFF",
                  margin: 0,
                  lineHeight: 1.2,
                }}
              >
                {timeUpAlarm.tableName}
              </h2>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  marginTop: 6,
                }}
              >
                Player: <span style={{ color: "var(--text-primary)" }}>{timeUpAlarm.customerName}</span>
              </div>
              <p
                style={{
                  fontSize: 12,
                  color: "var(--text-muted)",
                  margin: "8px 0 0",
                  lineHeight: 1.4,
                }}
              >
                Alarm is ringing continuously. Tap OK to silence the alarm, then collect payment or extend time.
              </p>
            </div>

            <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
              <button
                type="button"
                onClick={handleDismissTimeUpAlarm}
                className="btn btn-primary"
                style={{
                  height: 48,
                  fontSize: 15,
                  fontWeight: 800,
                  width: "100%",
                  background: "var(--amber)",
                  borderColor: "var(--amber)",
                  color: "#050607",
                  boxShadow: "0 4px 16px rgba(245, 158, 11, 0.35)",
                }}
              >
                OK — Stop Alarm
              </button>

              <button
                type="button"
                onClick={() => handleManageFromAlarm(timeUpAlarm.tableId)}
                className="btn"
                style={{
                  height: 42,
                  fontSize: 13,
                  fontWeight: 600,
                  width: "100%",
                  gap: 6,
                  color: "var(--text-primary)",
                }}
              >
                <Sliders size={14} />
                <span>Manage Table &amp; Collect Payment</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Mobile-Optimized Telemetry Alert Banner */}
      {activeToast && (
        <aside
          aria-label="Floor Alert Notification"
          role="status"
          style={{
            position: "fixed",
            top: "max(12px, env(safe-area-inset-top, 12px))",
            left: 12,
            right: 12,
            maxWidth: 440,
            margin: "0 auto",
            zIndex: 999999,
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "12px 14px",
            background: isAlarm ? "rgba(32, 18, 10, 0.98)" : "rgba(12, 22, 18, 0.98)",
            backdropFilter: "blur(14px)",
            WebkitBackdropFilter: "blur(14px)",
            border: isAlarm ? "1.5px solid rgba(245, 158, 11, 0.85)" : "1.5px solid rgba(16, 185, 129, 0.85)",
            borderRadius: 14,
            boxShadow: isAlarm
              ? "0 0 28px rgba(245, 158, 11, 0.35), 0 14px 36px rgba(0, 0, 0, 0.9)"
              : "0 0 28px rgba(16, 185, 129, 0.3), 0 14px 36px rgba(0, 0, 0, 0.9)",
            animation: "slideInDown 0.25s cubic-bezier(0.16, 1, 0.3, 1)",
          }}
        >
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              background: isAlarm ? "rgba(245, 158, 11, 0.2)" : "rgba(16, 185, 129, 0.18)",
              border: isAlarm ? "1px solid rgba(245, 158, 11, 0.5)" : "1px solid rgba(16, 185, 129, 0.4)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: isAlarm ? "var(--amber)" : "var(--accent-primary)",
              flexShrink: 0,
            }}
          >
            {isAlarm ? <AlertCircle size={20} /> : <CircleDot size={20} />}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 700,
                color: isAlarm ? "var(--amber)" : "var(--text-primary)",
                lineHeight: 1.3,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {activeToast.title}
              </span>
            </div>
            <div
              style={{
                fontSize: 12,
                color: "var(--text-secondary)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                marginTop: 2,
              }}
            >
              {activeToast.body}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {activeToast.table_id && (
              <button
                onClick={() => {
                  router.push(`/tables?focus=${activeToast.table_id}`);
                  setActiveToast(null);
                }}
                style={{
                  background: isAlarm ? "rgba(245, 158, 11, 0.15)" : "rgba(16, 185, 129, 0.15)",
                  border: isAlarm ? "1px solid rgba(245, 158, 11, 0.3)" : "1px solid rgba(16, 185, 129, 0.3)",
                  borderRadius: 6,
                  cursor: "pointer",
                  padding: "6px 8px",
                  color: isAlarm ? "var(--amber)" : "var(--accent-primary)",
                  display: "flex",
                  alignItems: "center",
                  fontSize: 11,
                  fontWeight: 600,
                  gap: 4,
                }}
                title="View Table"
              >
                <span>View</span>
                <ArrowUpRight size={13} />
              </button>
            )}
            <button
              onClick={() => setActiveToast(null)}
              style={{
                all: "unset",
                cursor: "pointer",
                padding: "6px",
                color: "var(--text-muted)",
                display: "flex",
                alignItems: "center",
              }}
              title="Dismiss"
            >
              <X size={16} />
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
