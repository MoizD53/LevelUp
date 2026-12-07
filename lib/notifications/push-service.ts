/**
 * Web Push & Native Notification Helper for Level Up.
 * Manages browser capability checks, Notification permission, Service Worker readiness,
 * VAPID key validation, PushManager subscriptions, and explicit error diagnostics.
 */

export type PushPermissionState = "granted" | "denied" | "default" | "unsupported";

export interface PushDiagnosticsResult {
  supported: boolean;
  error?: string;
}

export function checkPushSupportDiagnostics(): PushDiagnosticsResult {
  if (typeof window === "undefined") {
    return { supported: false, error: "Browser environment unavailable." };
  }
  if (!window.isSecureContext) {
    return {
      supported: false,
      error: "Web Push requires a secure HTTPS connection.",
    };
  }
  if (!("Notification" in window)) {
    return {
      supported: false,
      error: "This browser does not support Web Notifications.",
    };
  }
  if (!("serviceWorker" in navigator)) {
    return {
      supported: false,
      error: "Service Workers are not supported in this browser.",
    };
  }
  if (!("PushManager" in window)) {
    return {
      supported: false,
      error: "Push notifications are not supported in this browser (on iOS Safari, add the app to your Home Screen first).",
    };
  }
  return { supported: true };
}

export function isPushSupported(): boolean {
  return checkPushSupportDiagnostics().supported;
}

export function getNotificationPermissionState(): PushPermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export function decodeAndValidateVapidPublicKey(base64String: string): Uint8Array {
  const trimmed = (base64String || "").trim();
  if (!trimmed) {
    throw new Error("Missing VAPID public key.");
  }

  const padding = "=".repeat((4 - (trimmed.length % 4)) % 4);
  const base64 = (trimmed + padding).replace(/-/g, "+").replace(/_/g, "/");
  let rawData: string;
  try {
    rawData = window.atob(base64);
  } catch {
    throw new Error("Invalid base64url VAPID public key encoding.");
  }

  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  if (outputArray.length !== 65 || outputArray[0] !== 0x04) {
    throw new Error(
      `Invalid VAPID public key format (expected 65-byte uncompressed P-256 key, got ${outputArray.length} bytes).`
    );
  }

  return outputArray;
}

async function ensureServiceWorkerReady(): Promise<ServiceWorkerRegistration> {
  let reg = await navigator.serviceWorker.getRegistration("/");
  if (!reg) {
    reg = await navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  }

  if (reg.active) {
    return reg;
  }

  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(
      () =>
        reject(
          new Error(
            "Service worker is not active yet. Reload the page and try again."
          )
        ),
      10000
    )
  );

  const readyReg = await Promise.race([navigator.serviceWorker.ready, timeoutPromise]);
  if (!readyReg || !readyReg.active) {
    throw new Error("Service worker failed to activate for scope '/'.");
  }
  return readyReg;
}

async function fetchValidatedServerVapidKey(): Promise<{
  publicKey: string;
  keyBytes: Uint8Array;
}> {
  let res: Response;
  try {
    res = await fetch("/api/push/public-key", { cache: "no-store" });
  } catch {
    throw new Error("Unable to reach /api/push/public-key. Check your internet connection.");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.publicKey) {
    throw new Error(
      data?.error || `Server VAPID configuration error (HTTP ${res.status}).`
    );
  }

  const serverKey = String(data.publicKey).trim();
  const buildKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
  if (buildKey && buildKey !== serverKey) {
    throw new Error(
      "VAPID public key mismatch between deployed client bundle and server environment. Trigger a fresh Vercel rebuild."
    );
  }

  const keyBytes = decodeAndValidateVapidPublicKey(serverKey);
  return { publicKey: serverKey, keyBytes };
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Ensures the Owner's browser has an active PushManager subscription matching the
 * server's configured VAPID public key, and saves it in Turso (Owner-authorized only).
 */
export async function syncOwnerPushSubscription(): Promise<{
  subscribed: boolean;
  error?: string;
}> {
  const diag = checkPushSupportDiagnostics();
  if (!diag.supported) {
    return { subscribed: false, error: diag.error };
  }

  if (Notification.permission !== "granted") {
    return {
      subscribed: false,
      error:
        Notification.permission === "denied"
          ? "Browser notifications are blocked in site settings."
          : "Notification permission has not been granted yet.",
    };
  }

  try {
    const reg = await ensureServiceWorkerReady();
    if (!reg.pushManager) {
      return {
        subscribed: false,
        error: "PushManager is unavailable on the active service worker.",
      };
    }

    const { keyBytes } = await fetchValidatedServerVapidKey();

    let subscription = await reg.pushManager.getSubscription();
    if (subscription?.options?.applicationServerKey) {
      const existingKey = new Uint8Array(subscription.options.applicationServerKey);
      if (!uint8ArraysEqual(existingKey, keyBytes)) {
        await subscription.unsubscribe().catch(() => {});
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes as unknown as BufferSource,
      });
    }

    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success || data?.verified !== true) {
      return {
        subscribed: false,
        error:
          data?.error ||
          (res.status === 401 || res.status === 403
            ? "Owner authorization required. Sign out and sign back in as Owner."
            : `Failed to save and verify push subscription in database (HTTP ${res.status}).`),
      };
    }

    return { subscribed: true };
  } catch (err: any) {
    const msg =
      err?.name === "NotAllowedError"
        ? "Push subscription was blocked by browser permissions."
        : err?.name === "AbortError"
        ? "Browser push service rejected or aborted subscription (push service may be unavailable in this browser)."
        : err?.message || "Failed to subscribe to Web Push notifications.";
    return { subscribed: false, error: msg };
  }
}

/**
 * Prompts the Owner for browser Notification permission and registers Web Push subscription.
 */
export async function requestAndSubscribeOwnerPush(): Promise<{
  permission: PushPermissionState;
  subscribed: boolean;
  error?: string;
}> {
  const diag = checkPushSupportDiagnostics();
  if (!diag.supported) {
    return {
      permission: getNotificationPermissionState(),
      subscribed: false,
      error: diag.error,
    };
  }

  if (Notification.permission === "denied") {
    return {
      permission: "denied",
      subscribed: false,
      error:
        "Notifications are blocked in your browser. Click the site lock/info icon in the address bar and allow Notifications, then try again.",
    };
  }

  try {
    const permission =
      Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();

    if (permission === "denied") {
      return {
        permission: "denied",
        subscribed: false,
        error:
          "Notification permission was denied. Enable Notifications in browser site settings to receive alerts.",
      };
    }

    if (permission !== "granted") {
      return {
        permission,
        subscribed: false,
        error:
          "Notification permission prompt was dismissed or suppressed by the browser.",
      };
    }

    const syncRes = await syncOwnerPushSubscription();
    return {
      permission,
      subscribed: syncRes.subscribed,
      error: syncRes.error,
    };
  } catch (err: any) {
    return {
      permission: getNotificationPermissionState(),
      subscribed: false,
      error: err?.message || "Failed to request notification permission.",
    };
  }
}

export async function unsubscribeOwnerPush(): Promise<{
  success: boolean;
  error?: string;
}> {
  const diag = checkPushSupportDiagnostics();
  if (!diag.supported) {
    return { success: false, error: diag.error };
  }

  try {
    const reg = await ensureServiceWorkerReady();
    const subscription = await reg.pushManager.getSubscription();
    if (!subscription) return { success: true };

    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => {});

    await subscription.unsubscribe();
    return { success: true };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to unsubscribe from Web Push.",
    };
  }
}

export interface ActivePushState {
  active: boolean;
  browserSubscribed: boolean;
  dbVerified: boolean;
  error?: string;
}

/**
 * Verifies BOTH local browser PushManager subscription AND persisted active state in Turso.
 * If Chrome holds a local subscription that is missing from Turso, attempts to synchronize it
 * with the authenticated Owner session and surfaces any failure.
 */
export async function getActivePushSubscriptionState(): Promise<ActivePushState> {
  const diag = checkPushSupportDiagnostics();
  if (!diag.supported) {
    return { active: false, browserSubscribed: false, dbVerified: false, error: diag.error };
  }
  if (Notification.permission !== "granted") {
    return { active: false, browserSubscribed: false, dbVerified: false };
  }

  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    if (!reg || !reg.pushManager) {
      return { active: false, browserSubscribed: false, dbVerified: false };
    }
    const sub = await reg.pushManager.getSubscription();
    if (!sub) {
      return { active: false, browserSubscribed: false, dbVerified: false };
    }

    // Verify local browser subscription uses the current server VAPID key
    const { keyBytes } = await fetchValidatedServerVapidKey();
    if (sub.options?.applicationServerKey) {
      const existingKey = new Uint8Array(sub.options.applicationServerKey);
      if (!uint8ArraysEqual(existingKey, keyBytes)) {
        await sub.unsubscribe().catch(() => {});
        return {
          active: false,
          browserSubscribed: false,
          dbVerified: false,
          error: "Stale browser push subscription cleared. Click Enable Push to re-subscribe.",
        };
      }
    }

    const statusRes = await fetch("/api/push/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    const statusData = await statusRes.json().catch(() => ({}));

    if (!statusRes.ok) {
      return {
        active: false,
        browserSubscribed: true,
        dbVerified: false,
        error:
          statusData?.error ||
          (statusRes.status === 401 || statusRes.status === 403
            ? "Owner authorization required. Sign out and sign back in as Owner."
            : `Failed to verify push subscription status (HTTP ${statusRes.status}).`),
      };
    }

    if (statusData?.activeInDb === true) {
      return { active: true, browserSubscribed: true, dbVerified: true };
    }

    // Chrome has a local subscription, but Turso has no active record -> sync it now
    const syncRes = await syncOwnerPushSubscription();
    if (syncRes.subscribed) {
      return { active: true, browserSubscribed: true, dbVerified: true };
    }

    return {
      active: false,
      browserSubscribed: true,
      dbVerified: false,
      error:
        syncRes.error ||
        "Browser subscription exists locally but is not saved in the database.",
    };
  } catch (err: any) {
    return {
      active: false,
      browserSubscribed: false,
      dbVerified: false,
      error: err?.message || "Failed to verify Web Push subscription state.",
    };
  }
}

/**
 * Native phone notification helper via Service Worker (for foreground/local alerts).
 */
export async function showLocalNativeNotification({
  title,
  body,
  tag,
  url,
}: {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}) {
  if (typeof window === "undefined") return;

  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && reg.showNotification) {
        await reg.showNotification(title, {
          body,
          icon: "/icon.svg",
          badge: "/icon.svg",
          tag: tag || `levelup-${Date.now()}`,
          vibrate: [250, 100, 250, 100, 250],
          data: { url: url || "/tables" },
        } as NotificationOptions);
        return;
      }
    }

    new Notification(title, {
      body,
      icon: "/icon.svg",
      tag: tag || `levelup-${Date.now()}`,
    });
  } catch (err) {
    console.debug("Native notification dispatch error:", err);
  }
}
