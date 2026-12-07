/**
 * Web Push & Native Notification Helper for Level Up.
 * Manages browser Notification permission, PushManager subscriptions, and Service Worker notifications.
 */

export type PushPermissionState = "granted" | "denied" | "default" | "unsupported";

export function isPushSupported(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function getNotificationPermissionState(): PushPermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function fetchVapidPublicKey(): Promise<string | null> {
  try {
    const res = await fetch("/api/push/public-key", { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data?.publicKey) return String(data.publicKey);
    }
  } catch {
    // Fallback to public env var
  }
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null;
}

/**
 * Ensures the Owner's browser has an active PushManager subscription
 * and persists it on the backend (Owner-authorized only).
 */
export async function syncOwnerPushSubscription(): Promise<{
  subscribed: boolean;
  reason?: string;
}> {
  if (!isPushSupported()) {
    return { subscribed: false, reason: "unsupported" };
  }
  if (Notification.permission !== "granted") {
    return { subscribed: false, reason: Notification.permission };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    const publicKey = await fetchVapidPublicKey();
    if (!publicKey) {
      return { subscribed: false, reason: "missing_vapid_key" };
    }

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      });
    }

    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });

    if (!res.ok) {
      return { subscribed: false, reason: `server_${res.status}` };
    }

    return { subscribed: true };
  } catch (err) {
    console.debug("Web Push subscription sync error:", err);
    return { subscribed: false, reason: "subscribe_error" };
  }
}

/**
 * Prompts the Owner for browser Notification permission and registers Web Push subscription.
 */
export async function requestAndSubscribeOwnerPush(): Promise<{
  permission: PushPermissionState;
  subscribed: boolean;
}> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return { permission: "unsupported", subscribed: false };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return { permission, subscribed: false };
    }

    const syncRes = await syncOwnerPushSubscription();
    return { permission, subscribed: syncRes.subscribed };
  } catch {
    return {
      permission: getNotificationPermissionState(),
      subscribed: false,
    };
  }
}

export async function unsubscribeOwnerPush(): Promise<boolean> {
  if (!isPushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const subscription = await reg.pushManager.getSubscription();
    if (!subscription) return true;

    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => {});

    await subscription.unsubscribe();
    return true;
  } catch (err) {
    console.debug("Failed to unsubscribe Web Push:", err);
    return false;
  }
}

export async function getActivePushSubscriptionState(): Promise<boolean> {
  if (!isPushSupported() || Notification.permission !== "granted") return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return Boolean(sub);
  } catch {
    return false;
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
