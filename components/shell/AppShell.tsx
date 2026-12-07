"use client";

import { useState, useEffect, useCallback, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  CircleDot,
  Users,
  BarChart3,
  Settings,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LogOut,
  RefreshCw,
  ReceiptIndianRupee,
  IndianRupee,
  UserCheck,
  Clock,
  CreditCard,
  Menu,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import { Logo } from "@/components/ui/Logo";
import { PwaRegister } from "@/components/pwa/PwaRegister";
import { useAuth } from "@/lib/auth/AuthContext";
import { TerminalAuth } from "@/components/auth/TerminalAuth";
import { formatClubDateTime } from "@/lib/timezone";
import {
  checkPushSupportDiagnostics,
  getActivePushSubscriptionState,
  getNotificationPermissionState,
  requestAndSubscribeOwnerPush,
  unsubscribeOwnerPush,
  type PushPermissionState,
} from "@/lib/notifications/push-service";
import type { OwnerNotificationRecord } from "@/lib/types";

const NotificationListener = dynamic(
  () => import("@/components/realtime/NotificationListener").then((mod) => mod.NotificationListener),
  { ssr: false }
);

// Owner Navigation (Clean 8 items including Payments & Udhar)
const ownerNav = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/tables", label: "Live Tables", icon: CircleDot },
  { href: "/pricing", label: "Table Pricing", icon: IndianRupee },
  { href: "/payments", label: "Payments & Udhar", icon: CreditCard },
  { href: "/expenses", label: "Expenses", icon: ReceiptIndianRupee },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/staff", label: "Staff", icon: UserCheck },
  { href: "/customers", label: "Customers", icon: Users },
];

// Manager Navigation (Floor Operations & Table Pricing)
const managerNav = [
  { href: "/", label: "Live Tables", icon: CircleDot },
  { href: "/sessions", label: "Sessions", icon: Clock },
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/payments", label: "Payments", icon: CreditCard },
  { href: "/pricing", label: "Table Pricing", icon: IndianRupee },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, isAuthenticated, isLoading, logout, isOwner } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [ownerNotifs, setOwnerNotifs] = useState<OwnerNotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifAuthError, setNotifAuthError] = useState(false);
  const [pushPerm, setPushPerm] = useState<PushPermissionState>("default");
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [testPushBusy, setTestPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const path = usePathname();
  const router = useRouter();

  const refreshPushState = useCallback(async () => {
    setPushPerm(getNotificationPermissionState());
    if (!isOwner) {
      setPushSubscribed(false);
      return null;
    }
    const state = await getActivePushSubscriptionState();
    const isVerifiedActive = Boolean(state.active && state.dbVerified);
    setPushSubscribed(isVerifiedActive);
    if (!isVerifiedActive && state.error) {
      setPushFeedback(null);
      setPushError(state.error);
    } else if (isVerifiedActive) {
      setPushError(null);
    }
    return state;
  }, [isOwner]);

  const loadOwnerNotifs = useCallback(async () => {
    if (!isOwner) return;
    try {
      const res = await fetch("/api/notifications?limit=30", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setNotifAuthError(true);
        return;
      }
      if (!res.ok) return;
      setNotifAuthError(false);
      const data = await res.json();
      setOwnerNotifs(data.notifications || []);
      setUnreadCount(Number(data.unreadCount || 0));
    } catch {
      // Ignore transient network errors
    }
  }, [isOwner]);

  useEffect(() => {
    if (!isOwner) return;
    loadOwnerNotifs();
    refreshPushState();

    const handleData = (e: Event) => {
      const detail = (e as CustomEvent<{ notifications: OwnerNotificationRecord[]; unreadCount: number }>).detail;
      if (detail) {
        setOwnerNotifs(detail.notifications || []);
        setUnreadCount(Number(detail.unreadCount || 0));
        setNotifAuthError(false);
      }
    };
    const handleRefresh = () => {
      loadOwnerNotifs();
      refreshPushState();
    };
    const handlePushSyncStatus = (e: Event) => {
      const detail = (e as CustomEvent<{ subscribed: boolean; error?: string }>).detail;
      if (detail) {
        setPushSubscribed(detail.subscribed);
        if (!detail.subscribed && detail.error) {
          setPushError(detail.error);
        } else if (detail.subscribed) {
          setPushError(null);
        }
      }
    };

    window.addEventListener("levelup_owner_notifications_data", handleData);
    window.addEventListener("levelup_owner_notifications_updated", handleRefresh);
    window.addEventListener("levelup_push_sync_status", handlePushSyncStatus);
    return () => {
      window.removeEventListener("levelup_owner_notifications_data", handleData);
      window.removeEventListener("levelup_owner_notifications_updated", handleRefresh);
      window.removeEventListener("levelup_push_sync_status", handlePushSyncStatus);
    };
  }, [isOwner, loadOwnerNotifs, refreshPushState]);

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushError(null);
    setPushFeedback(null);
    const res = await requestAndSubscribeOwnerPush();

    if (!res.subscribed) {
      setPushPerm(getNotificationPermissionState());
      setPushSubscribed(false);
      setPushBusy(false);
      setPushError(res.error || "Failed to save push subscription to database.");
      return;
    }

    const verifiedState = await refreshPushState();
    setPushBusy(false);

    if (verifiedState?.active && verifiedState?.dbVerified) {
      setPushFeedback("Push notifications verified and active on this browser.");
    } else {
      setPushSubscribed(false);
      setPushError(
        verifiedState?.error ||
          "Browser subscribed locally, but server database verification failed."
      );
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    setPushError(null);
    setPushFeedback(null);
    const res = await unsubscribeOwnerPush();
    await refreshPushState();
    setPushBusy(false);
    if (!res.success && res.error) {
      setPushError(res.error);
    }
  };

  const handleSendTestPush = async () => {
    setTestPushBusy(true);
    setPushError(null);
    setPushFeedback(null);
    try {
      const res = await fetch("/api/push/test", {
        method: "POST",
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setPushError(data?.error || `Test push failed (HTTP ${res.status}).`);
        return;
      }
      if (data.totalActiveSubscriptions === 0) {
        setPushError("No active Owner subscriptions found in database.");
      } else if (data.failedCount > 0 && data.sentCount === 0) {
        const firstErr = data.results?.[0]?.error || "Delivery failed";
        setPushError(`Test push failed for all ${data.totalActiveSubscriptions} subscription(s): ${firstErr}`);
      } else if (data.failedCount > 0) {
        setPushFeedback(
          `Test push sent to ${data.sentCount}/${data.totalActiveSubscriptions} subscription(s) (${data.failedCount} failed).`
        );
      } else {
        setPushFeedback(
          `Test push delivered to ${data.sentCount}/${data.totalActiveSubscriptions} active subscription(s).`
        );
      }
    } catch {
      setPushError("Unable to reach /api/push/test. Check your connection.");
    } finally {
      setTestPushBusy(false);
    }
  };

  const handleMarkRead = async (ids?: string[], all = false) => {
    try {
      await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(all ? { all: true } : { ids }),
      });
      await loadOwnerNotifs();
    } catch {}
  };

  // Restore sidebar collapsed preference from localStorage
  useEffect(() => {
    try {
      const stored = localStorage.getItem("levelup_sidebar_collapsed");
      if (stored !== null) {
        setCollapsed(stored === "true");
      }
    } catch (e) {}
  }, []);

  // Close dropdowns on click outside or Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest(".user-profile-wrapper") && !target.closest(".notif-wrapper")) {
        setProfileOpen(false);
        setNotifOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setProfileOpen(false);
        setNotifOpen(false);
        setMobileDrawerOpen(false);
      }
    };

    if (profileOpen || notifOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("touchstart", handleClickOutside);
    }
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [profileOpen, notifOpen]);

  // Lock body scroll when mobile navigation drawer is open
  useEffect(() => {
    if (mobileDrawerOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileDrawerOpen]);

  const toggleSidebar = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem("levelup_sidebar_collapsed", String(next));
    } catch (e) {}
  };

  const handleRefresh = () => {
    setRefreshing(true);
    // Dispatch floor update event
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    setTimeout(() => setRefreshing(false), 500);
  };

  // If restoring auth session from localStorage
  if (isLoading) {
    return (
      <div
        style={{
          minHeight: "100vh",
          background: "var(--bg-app)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: "var(--accent-primary)",
            boxShadow: "0 0 12px var(--accent-primary)",
            display: "inline-block",
            animation: "pulse 1.5s infinite",
          }}
        />
      </div>
    );
  }

  // Terminal Lock / Auth Protection
  if (!isAuthenticated) {
    return <TerminalAuth />;
  }

  const currentNav = isOwner ? ownerNav : managerNav;

  const renderNavItems = (isDrawer = false) => {
    return currentNav.map(({ href, label, icon: Icon }) => {
      const active = path === href;
      return (
        <Link
          key={href}
          href={href}
          className="nav-item"
          data-tip={label}
          aria-current={active ? "page" : undefined}
          onClick={() => isDrawer && setMobileDrawerOpen(false)}
          title={collapsed && !isDrawer ? label : undefined}
        >
          <Icon size={18} strokeWidth={active ? 2.4 : 1.8} style={{ flexShrink: 0 }} />
          {(!collapsed || isDrawer) && (
            <span className="nav-item-label" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {label}
            </span>
          )}
        </Link>
      );
    });
  };

  return (
    <div className={`shell ${collapsed ? "sidebar-collapsed" : ""}`}>
      <PwaRegister />
      <NotificationListener />

      {/* Premium Collapsible Navigation Sidebar (Desktop) */}
      <aside className={`sidebar ${collapsed ? "collapsed" : ""}`} aria-label="Main Navigation">
        {/* Sidebar Header with Brand & Collapse Toggle */}
        <div className="sidebar-header">
          {collapsed ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "100%", gap: 10 }}>
              <Logo compact />
              <button
                onClick={toggleSidebar}
                className="sidebar-toggle-btn"
                title="Expand sidebar"
                aria-label="Expand sidebar"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
              <Logo />
              <button
                onClick={toggleSidebar}
                className="sidebar-toggle-btn"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
              >
                <ChevronLeft size={15} />
              </button>
            </div>
          )}
        </div>

        {/* Navigation Items */}
        <nav className="nav-rail-group" aria-label="Role Navigation">
          {renderNavItems(false)}
        </nav>

        {/* Bottom Rail Utilities */}
        <div
          style={{
            marginTop: "auto",
            display: "flex",
            flexDirection: "column",
            alignItems: collapsed ? "center" : "stretch",
            gap: 8,
            paddingTop: 12,
            borderTop: "1px solid var(--border-subtle)",
            width: "100%",
          }}
        >
          {/* Sign Out Button */}
          <button
            onClick={logout}
            className="nav-item"
            data-tip="Sign Out"
            style={{ color: "var(--amber)", width: collapsed ? 46 : "100%" }}
            title={collapsed ? "Sign Out" : undefined}
          >
            <LogOut size={16} strokeWidth={2} style={{ flexShrink: 0 }} />
            {!collapsed && <span className="nav-item-label">Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileDrawerOpen && (
        <div
          className="mobile-drawer-overlay"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div
            className="mobile-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20, paddingBottom: 12, borderBottom: "1px solid var(--border-subtle)" }}>
              <Logo />
              <button
                onClick={() => setMobileDrawerOpen(false)}
                className="btn"
                style={{ width: 32, height: 32, padding: 0 }}
                aria-label="Close navigation"
              >
                <X size={16} />
              </button>
            </div>

            <nav style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
              {renderNavItems(true)}
            </nav>

            <div style={{ marginTop: "auto", paddingTop: 14, borderTop: "1px solid var(--border-subtle)" }}>
              <button
                onClick={() => {
                  setMobileDrawerOpen(false);
                  logout();
                }}
                className="nav-item"
                style={{ width: "100%", color: "var(--amber)" }}
              >
                <LogOut size={16} />
                <span className="nav-item-label">Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="main">
        {/* Simplified Top Toolbar */}
        <header className="topbar">
          {/* Left area: Hamburger on mobile, Mobile Brand, Page title */}
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {/* Mobile Menu Hamburger */}
            <button
              onClick={() => setMobileDrawerOpen(true)}
              className="btn mobile-only-btn"
              aria-label="Open Navigation"
              style={{ width: 34, height: 34, padding: 0 }}
            >
              <Menu size={16} />
            </button>

            {/* Mobile Brand when sidebar is hidden */}
            <div className="mobile-only-brand">
              <Logo compact />
            </div>

            {/* Current Section Title */}
            <div className="topbar-context-title">
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                {currentNav.find((n) => n.href === path)?.label || (path === "/tables" ? "Live Tables" : "Level Up")}
              </span>
            </div>
          </div>

          {/* Right Topbar Controls */}
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
            {/* Owner-only Refresh live floor data & Notifications */}
            {isOwner && (
              <>
                <button
                  onClick={handleRefresh}
                  className="btn"
                  style={{ width: 34, height: 34, padding: 0 }}
                  title="Refresh live floor data"
                  aria-label="Refresh live data"
                >
                  <RefreshCw
                    size={14}
                    style={{
                      animation: refreshing ? "spin 0.6s linear infinite" : "none",
                      color: "var(--text-muted)",
                    }}
                  />
                </button>

                {/* Notification Control & Dropdown */}
                <div className="notif-wrapper" style={{ position: "relative" }}>
                  <button
                    onClick={() => {
                      const next = !notifOpen;
                      setNotifOpen(next);
                      setProfileOpen(false);
                      if (next) {
                        loadOwnerNotifs();
                        refreshPushState();
                      }
                    }}
                    className="btn"
                    style={{ width: 34, height: 34, padding: 0, position: "relative" }}
                    aria-label="System notifications"
                  >
                    <Bell size={15} style={{ color: unreadCount > 0 ? "var(--accent-primary)" : "var(--text-secondary)" }} />
                    {unreadCount > 0 && (
                      <span
                        style={{
                          position: "absolute",
                          top: -4,
                          right: -4,
                          minWidth: 16,
                          height: 16,
                          padding: "0 4px",
                          borderRadius: 999,
                          background: "var(--accent-primary)",
                          color: "#030806",
                          fontSize: 10,
                          fontWeight: 800,
                          fontFamily: "var(--font-mono)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          boxShadow: "0 0 8px rgba(0, 199, 138, 0.5)",
                        }}
                      >
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    )}
                  </button>

                  {notifOpen && (
                    <div
                      className="dropdown-menu"
                      style={{
                        position: "absolute",
                        top: "calc(100% + 8px)",
                        right: 0,
                        width: 340,
                        maxWidth: "calc(100vw - 24px)",
                        padding: "14px",
                        zIndex: 60,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: 10,
                          paddingBottom: 8,
                          borderBottom: "1px solid var(--border-subtle)",
                          gap: 8,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text-primary)" }}>
                            Owner Alerts
                          </span>
                          {unreadCount > 0 && (
                            <span className="badge" style={{ fontSize: 10, padding: "2px 6px", color: "var(--accent-primary)" }}>
                              {unreadCount} unread
                            </span>
                          )}
                        </div>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            style={{ all: "unset", fontSize: 11, color: "var(--accent-primary)", fontWeight: 600, cursor: "pointer" }}
                            onClick={() => handleMarkRead(undefined, true)}
                          >
                            Mark all read
                          </button>
                        )}
                      </div>

                      {/* Push Subscription Status Bar */}
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                          padding: "8px 10px",
                          borderRadius: "var(--r-xs)",
                          background: "var(--bg-surface-inset)",
                          border: "1px solid var(--border-subtle)",
                          marginBottom: 10,
                          fontSize: 11,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                          {!checkPushSupportDiagnostics().supported ? (
                            <span style={{ color: "var(--amber)" }}>
                              {checkPushSupportDiagnostics().error}
                            </span>
                          ) : pushPerm === "denied" ? (
                            <span style={{ color: "var(--amber)" }}>
                              Browser notifications blocked — enable in site settings
                            </span>
                          ) : pushPerm === "granted" && pushSubscribed ? (
                            <>
                              <span style={{ color: "var(--accent-primary)", fontWeight: 600 }}>
                                ● Background Push Active
                              </span>
                              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <button
                                  type="button"
                                  disabled={testPushBusy || pushBusy}
                                  onClick={handleSendTestPush}
                                  className="btn"
                                  style={{ height: 22, padding: "0 7px", fontSize: 10, fontWeight: 600 }}
                                >
                                  {testPushBusy ? "Sending..." : "Send Test Push"}
                                </button>
                                <button
                                  type="button"
                                  disabled={pushBusy || testPushBusy}
                                  onClick={handleDisablePush}
                                  style={{ all: "unset", fontSize: 10.5, color: "var(--text-muted)", cursor: "pointer", textDecoration: "underline" }}
                                >
                                  Disable
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <span style={{ color: "var(--text-secondary)" }}>
                                Receive alerts when closed
                              </span>
                              <button
                                type="button"
                                disabled={pushBusy}
                                onClick={handleEnablePush}
                                className="btn btn-primary"
                                style={{ height: 24, padding: "0 8px", fontSize: 10.5, fontWeight: 700 }}
                              >
                                {pushBusy ? "Enabling..." : "Enable Push"}
                              </button>
                            </>
                          )}
                        </div>
                        {pushError && (
                          <div style={{ color: "var(--danger)", fontSize: 10.5, lineHeight: 1.35 }} role="alert">
                            {pushError}
                          </div>
                        )}
                        {pushFeedback && !pushError && (
                          <div style={{ color: "var(--accent-primary)", fontSize: 10.5, lineHeight: 1.35 }}>
                            {pushFeedback}
                          </div>
                        )}
                      </div>

                      {notifAuthError ? (
                        <div style={{ fontSize: 11.5, color: "var(--amber)", padding: "10px 4px", lineHeight: 1.4 }}>
                          Please sign out and sign back in as Owner to sync server notifications.
                        </div>
                      ) : ownerNotifs.length === 0 ? (
                        <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", padding: "18px 8px" }}>
                          No match start notifications yet.
                        </div>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 320, overflowY: "auto", paddingRight: 2 }}>
                          {ownerNotifs.map((n) => (
                            <div
                              key={n.id}
                              style={{
                                padding: "8px 10px",
                                borderRadius: "var(--r-xs)",
                                background: n.is_read ? "transparent" : "rgba(0, 199, 138, 0.07)",
                                border: n.is_read ? "1px solid var(--border-subtle)" : "1px solid rgba(0, 199, 138, 0.25)",
                                display: "flex",
                                flexDirection: "column",
                                gap: 4,
                              }}
                            >
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6 }}>
                                <div style={{ fontSize: 12, fontWeight: n.is_read ? 600 : 700, color: "var(--text-primary)", lineHeight: 1.3 }}>
                                  {!n.is_read && (
                                    <span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: "var(--accent-primary)", marginRight: 6, verticalAlign: "middle" }} />
                                  )}
                                  {n.title}
                                </div>
                                <span style={{ fontSize: 10, color: "var(--text-muted)", fontFamily: "var(--font-mono)", flexShrink: 0 }}>
                                  {formatClubDateTime(n.started_at || n.created_at)}
                                </span>
                              </div>
                              <div style={{ fontSize: 11, color: "var(--text-secondary)", lineHeight: 1.35 }}>
                                {n.body}
                              </div>
                              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 2 }}>
                                {n.table_id && (
                                  <button
                                    type="button"
                                    style={{ all: "unset", fontSize: 10.5, color: "var(--accent-primary)", fontWeight: 600, cursor: "pointer" }}
                                    onClick={() => {
                                      if (!n.is_read) handleMarkRead([n.id]);
                                      setNotifOpen(false);
                                      router.push(`/tables?focus=${n.table_id}`);
                                    }}
                                  >
                                    View Table
                                  </button>
                                )}
                                {!n.is_read && (
                                  <button
                                    type="button"
                                    style={{ all: "unset", fontSize: 10.5, color: "var(--text-muted)", cursor: "pointer" }}
                                    onClick={() => handleMarkRead([n.id])}
                                  >
                                    Mark read
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div
                        style={{
                          marginTop: 10,
                          paddingTop: 8,
                          borderTop: "1px solid var(--border-subtle)",
                          textAlign: "center",
                        }}
                      >
                        <button
                          style={{ all: "unset", fontSize: 11, color: "var(--text-muted)", fontWeight: 600, cursor: "pointer" }}
                          onClick={() => setNotifOpen(false)}
                        >
                          Close
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Profile Pill & Simplified Dropdown */}
            <div className="user-profile-wrapper" style={{ position: "relative" }}>
              <div
                className="user-profile-badge"
                aria-label="User profile"
                onClick={() => {
                  setProfileOpen(!profileOpen);
                  setNotifOpen(false);
                }}
              >
                <div className="avatar-circle">{isOwner ? "OW" : "MG"}</div>
                <div className="user-profile-info" style={{ display: "flex", flexDirection: "column", textAlign: "left" }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-primary)", lineHeight: 1.2 }}>
                    {isOwner ? "Owner" : "Manager"}
                  </span>
                  <span style={{ fontSize: 10, color: "var(--text-muted)", lineHeight: 1 }}>
                    {isOwner ? "Proprietor" : "Floor Ops"}
                  </span>
                </div>
                <ChevronDown size={12} style={{ color: "var(--text-muted)", marginLeft: 2 }} />
              </div>

              {profileOpen && (
                <div
                  className="dropdown-menu"
                  style={{
                    position: "absolute",
                    top: "calc(100% + 8px)",
                    right: 0,
                    width: 220,
                    padding: "10px",
                    zIndex: 60,
                  }}
                >
                  {/* Logged-in user identity */}
                  <div style={{ padding: "6px 8px 10px", display: "flex", alignItems: "center", gap: 10 }}>
                    <div className="avatar-circle" style={{ width: 34, height: 34, fontSize: 12, flexShrink: 0 }}>
                      {isOwner ? "OW" : "MG"}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: "var(--text-primary)",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {user?.title || (isOwner ? "Club Owner" : "Floor Manager")}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)", textTransform: "capitalize" }}>
                        {isOwner ? "Owner & Admin" : "Floor Manager"}
                      </div>
                    </div>
                  </div>

                  {/* Subtle divider */}
                  <div style={{ height: 1, background: "var(--border-subtle)", margin: "4px 0 6px" }} />

                  {/* Sign Out Button */}
                  <button
                    className="dropdown-item"
                    style={{
                      color: "var(--danger)",
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 10px",
                      borderRadius: "var(--r-xs)",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                    onClick={() => {
                      setProfileOpen(false);
                      logout();
                    }}
                  >
                    <LogOut size={14} />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="page">{children}</main>
      </div>

      {/* Ergonomic Mobile Bottom Navigation Dock (Native App Style) */}
      <nav className="mobile-nav" aria-label="Mobile Navigation">
        {isOwner ? (
          <>
            <Link
              href="/"
              className={`mobile-nav-item ${path === "/" ? "active" : ""}`}
              aria-current={path === "/" ? "page" : undefined}
            >
              <LayoutDashboard size={20} strokeWidth={path === "/" ? 2.4 : 1.8} />
              <span className="mobile-nav-label">Dashboard</span>
            </Link>
            <Link
              href="/tables"
              className={`mobile-nav-item ${path === "/tables" ? "active" : ""}`}
              aria-current={path === "/tables" ? "page" : undefined}
            >
              <CircleDot size={20} strokeWidth={path === "/tables" ? 2.4 : 1.8} />
              <span className="mobile-nav-label">Tables</span>
            </Link>
            <Link
              href="/pricing"
              className={`mobile-nav-item ${path === "/pricing" ? "active" : ""}`}
              aria-current={path === "/pricing" ? "page" : undefined}
            >
              <IndianRupee size={20} strokeWidth={path === "/pricing" ? 2.4 : 1.8} />
              <span className="mobile-nav-label">Rates</span>
            </Link>
            <Link
              href="/expenses"
              className={`mobile-nav-item ${path === "/expenses" ? "active" : ""}`}
              aria-current={path === "/expenses" ? "page" : undefined}
            >
              <ReceiptIndianRupee size={20} strokeWidth={path === "/expenses" ? 2.4 : 1.8} />
              <span className="mobile-nav-label">Expenses</span>
            </Link>
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="mobile-nav-item"
              aria-label="Open Full Navigation Menu"
            >
              <Menu size={20} strokeWidth={1.8} />
              <span className="mobile-nav-label">More</span>
            </button>
          </>
        ) : (
          managerNav.map(({ href, label, icon: Icon }) => {
            const active = path === href;
            // Short labels for tight phone screens
            const shortLabel =
              label === "Live Tables"
                ? "Tables"
                : label === "Table Pricing"
                ? "Rates"
                : label;

            return (
              <Link
                key={href}
                href={href}
                className={`mobile-nav-item ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={20} strokeWidth={active ? 2.4 : 1.8} />
                <span className="mobile-nav-label">{shortLabel}</span>
              </Link>
            );
          })
        )}
      </nav>
    </div>
  );
}
