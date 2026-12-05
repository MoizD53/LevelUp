"use client";

import { useState, useEffect, useMemo } from "react";
import {
  CreditCard,
  DollarSign,
  Banknote,
  Search,
  CheckCircle2,
  Clock,
  ArrowLeft,
  ArrowUpRight,
} from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  getLiveSessions,
  settleSessionPayment,
  refundSessionPayment,
  getBusinessKPIs,
  getUdharDebtors,
} from "@/lib/turso/service";
import { formatClubDateTime } from "@/lib/timezone";
import type { SessionRow } from "@/lib/types";

export default function PaymentsPage() {
  const { user, isOwner } = useAuth();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [todayCollectedTotal, setTodayCollectedTotal] = useState(0);
  const [todayCashTotal, setTodayCashTotal] = useState(0);
  const [todayDigitalTotal, setTodayDigitalTotal] = useState(0);
  const [totalPendingUdhar, setTotalPendingUdhar] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [tabFilter, setTabFilter] = useState<"all" | "udhar" | "settled">("all");
  const [settlingSession, setSettlingSession] = useState<SessionRow | null>(null);
  const [settleMethod, setSettleMethod] = useState<"cash" | "upi">("cash");
  const [settleAmount, setSettleAmount] = useState<string>("");
  const [settleReference, setSettleReference] = useState("");
  const [settleError, setSettleError] = useState<string | null>(null);
  const [refundingSession, setRefundingSession] = useState<SessionRow | null>(null);
  const [refundAmount, setRefundAmount] = useState<string>("");
  const [refundMethod, setRefundMethod] = useState<"cash" | "upi">("cash");
  const [refundReason, setRefundReason] = useState<string>("");
  const [refundCancel, setRefundCancel] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [data, kpis, debtors] = await Promise.all([
        getLiveSessions(500),
        getBusinessKPIs(),
        getUdharDebtors(),
      ]);
      setSessions(data);
      setTodayCollectedTotal(kpis.todayCollection);
      setTodayCashTotal(kpis.cashCollection);
      setTodayDigitalTotal(kpis.digitalCollection);
      setTotalPendingUdhar(debtors.reduce((sum, d) => sum + d.totalUdhar, 0));
    } catch (err) {
      console.error("Failed to load payments:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const handleSync = () => loadData();
    window.addEventListener("levelup_floor_update", handleSync);
    return () => window.removeEventListener("levelup_floor_update", handleSync);
  }, []);

  const getSessionRemainingDue = (s: SessionRow) => {
    const alreadyPaid = (s.cash_paid || 0) + (s.upi_paid || 0);
    if (s.udhar_amount != null && s.udhar_amount > 0) return s.udhar_amount;
    if (s.paid || s.payment_status === "Paid") return 0;
    return Math.max(0, (s.amount || 0) - alreadyPaid);
  };

  // Filtered Payments / Udhar list
  const filteredList = useMemo(() => {
    return sessions.filter((s) => {
      const rem = getSessionRemainingDue(s);
      const isUdhar = s.status === "completed" && (!s.paid || s.payment_status !== "Paid" || rem > 0);
      if (tabFilter === "udhar" && !isUdhar) return false;
      if (tabFilter === "settled" && !s.paid) return false;

      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const matchesPlayer = s.player.toLowerCase().includes(q);
        const matchesPhone = s.phone ? s.phone.toLowerCase().includes(q) : false;
        const matchesTable = s.table.toLowerCase().includes(q);
        if (!matchesPlayer && !matchesPhone && !matchesTable) return false;
      }
      return true;
    });
  }, [sessions, search, tabFilter]);

  const handleSettleSubmit = async () => {
    if (!settlingSession) return;
    const remDue = getSessionRemainingDue(settlingSession);
    const amountNum = parseFloat(settleAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      setSettleError("Enter a valid collection amount greater than ₹0.");
      return;
    }
    if (amountNum > remDue) {
      setSettleError(`Amount (₹${amountNum}) cannot exceed remaining Udhar balance (₹${remDue}).`);
      return;
    }
    setIsSubmitting(true);
    setSettleError(null);

    const res = await settleSessionPayment({
      sessionId: settlingSession.id,
      cashReceived: settleMethod === "cash" ? amountNum : 0,
      upiReceived: settleMethod === "upi" ? amountNum : 0,
      upiReference: settleMethod === "upi" ? settleReference : undefined,
      managerName: user?.username || "manager",
    });

    setIsSubmitting(false);
    if (res.success) {
      setSettlingSession(null);
      loadData();
    } else {
      setSettleError(res.error || "Failed to settle balance.");
    }
  };

  const handleRefundSubmit = async () => {
    if (!refundingSession) return;
    const maxRef = (refundingSession.cash_paid || 0) + (refundingSession.upi_paid || 0);
    const refNum = parseFloat(refundAmount);
    if (isNaN(refNum) || refNum <= 0 || refNum > maxRef) {
      setSettleError(`Refund must be between ₹1 and ₹${maxRef}.`);
      return;
    }
    setIsSubmitting(true);
    setSettleError(null);
    const res = await refundSessionPayment({
      sessionId: refundingSession.id,
      refundAmount: refNum,
      paymentMethod: refundMethod,
      cancelSession: refundCancel,
      reason: refundReason.trim() || undefined,
      managerName: user?.username || "owner",
    });
    setIsSubmitting(false);
    if (res.success) {
      setRefundingSession(null);
      loadData();
    } else {
      setSettleError(res.error || "Failed to process refund.");
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow" style={{ marginBottom: 4 }}>
            <span>Cashier &amp; Reconciliation</span>
          </div>
          <h1>Operational Payments &amp; Udhar</h1>
        </div>

        <Link href="/">
          <button className="btn" style={{ height: 34, fontSize: 12, gap: 6 }}>
            <ArrowLeft size={14} />
            <span>Return to Live Floor</span>
          </button>
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid-4" style={{ marginBottom: 24 }}>
        <div className="glass-card" style={{ padding: "16px 18px" }}>
          <div className="eyebrow" style={{ marginBottom: 4 }}>Today's Total Collected</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-mono)" }}>
            ₹{todayCollectedTotal.toLocaleString("en-IN")}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>Actual receipts today (IST)</div>
        </div>

        <div className="glass-card" style={{ padding: "16px 18px" }}>
          <div className="eyebrow" style={{ marginBottom: 4 }}>Cash Drawer</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-mono)" }}>
            ₹{todayCashTotal.toLocaleString("en-IN")}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>Physical cash collected today</div>
        </div>

        <div className="glass-card" style={{ padding: "16px 18px" }}>
          <div className="eyebrow" style={{ marginBottom: 4 }}>UPI / Digital (QR)</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--accent-primary)", fontFamily: "var(--font-mono)" }}>
            ₹{todayDigitalTotal.toLocaleString("en-IN")}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>Direct bank / UPI transfers today</div>
        </div>

        <div className="glass-card" style={{ padding: "16px 18px" }}>
          <div className="eyebrow" style={{ color: "var(--amber)", marginBottom: 4 }}>Outstanding Udhar</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--amber)", fontFamily: "var(--font-mono)" }}>
            ₹{totalPendingUdhar.toLocaleString("en-IN")}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>Total uncollected player balances</div>
        </div>
      </div>

      {/* Payment Transactions & Settlement Table */}
      <div className="glass-card" style={{ padding: 0, overflow: "hidden" }}>
        <div
          style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--border-subtle)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", margin: 0 }}>
              Settlement &amp; Collections Stream
            </h2>
            <div style={{ display: "flex", gap: 4, background: "var(--bg-surface-inset)", padding: 2, borderRadius: "var(--r-xs)", border: "1px solid var(--border-subtle)" }}>
              <button
                type="button"
                onClick={() => setTabFilter("all")}
                style={{
                  all: "unset",
                  padding: "4px 10px",
                  fontSize: 11.5,
                  borderRadius: "var(--r-xs)",
                  cursor: "pointer",
                  fontWeight: tabFilter === "all" ? 700 : 500,
                  color: tabFilter === "all" ? "var(--text-primary)" : "var(--text-muted)",
                  background: tabFilter === "all" ? "var(--bg-surface-raised)" : "transparent",
                }}
              >
                All ({sessions.length})
              </button>
              <button
                type="button"
                onClick={() => setTabFilter("udhar")}
                style={{
                  all: "unset",
                  padding: "4px 10px",
                  fontSize: 11.5,
                  borderRadius: "var(--r-xs)",
                  cursor: "pointer",
                  fontWeight: tabFilter === "udhar" ? 700 : 600,
                  color: tabFilter === "udhar" ? "#000" : "var(--amber)",
                  background: tabFilter === "udhar" ? "var(--amber)" : "rgba(245, 158, 11, 0.12)",
                }}
              >
                ⚠️ Udhar Khata ({sessions.filter((s) => !s.paid || s.payment_status !== "Paid" || (s.udhar_amount && s.udhar_amount > 0)).length})
              </button>
              <button
                type="button"
                onClick={() => setTabFilter("settled")}
                style={{
                  all: "unset",
                  padding: "4px 10px",
                  fontSize: 11.5,
                  borderRadius: "var(--r-xs)",
                  cursor: "pointer",
                  fontWeight: tabFilter === "settled" ? 700 : 500,
                  color: tabFilter === "settled" ? "var(--accent-primary)" : "var(--text-muted)",
                  background: tabFilter === "settled" ? "rgba(0, 199, 138, 0.15)" : "transparent",
                }}
              >
                Settled ({sessions.filter((s) => s.paid && s.payment_status === "Paid" && (!s.udhar_amount || s.udhar_amount <= 0)).length})
              </button>
            </div>
          </div>

          <div style={{ position: "relative", minWidth: 200 }}>
            <Search
              size={13}
              style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }}
            />
            <input
              placeholder="Search player, table..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                width: "100%",
                height: 30,
                paddingLeft: 28,
                paddingRight: 8,
                background: "var(--bg-surface-inset)",
                border: "1px solid var(--border-default)",
                borderRadius: "var(--r-xs)",
                color: "var(--text-primary)",
                fontSize: 11.5,
              }}
            />
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className="ledger-table" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ background: "var(--bg-surface-inset)", borderBottom: "1px solid var(--border-subtle)" }}>
                <th style={{ textAlign: "left", padding: "10px 16px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Player</th>
                <th style={{ textAlign: "left", padding: "10px 16px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Table</th>
                <th style={{ textAlign: "left", padding: "10px 16px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Date &amp; Time</th>
                <th style={{ textAlign: "right", padding: "10px 16px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Amount</th>
                <th style={{ textAlign: "left", padding: "10px 16px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Status / Mode</th>
                <th style={{ textAlign: "left", padding: "10px 16px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Cashier</th>
                <th style={{ textAlign: "right", padding: "10px 16px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredList.map((s) => (
                <tr key={s.id} style={{ borderBottom: "1px solid var(--border-subtle)" }} className="table-row-hover">
                  <td style={{ padding: "12px 16px" }}>
                    <div style={{ fontWeight: 600, color: "var(--text-primary)", fontSize: 13 }}>{s.player}</div>
                    {s.phone && <div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>{s.phone}</div>}
                  </td>
                  <td style={{ padding: "12px 16px", fontSize: 12, color: "var(--text-secondary)" }}>
                    {s.table_kind === "Cafe" ? "Counter (Drinks & Cigg)" : s.table} {s.game_type ? `(${s.game_type})` : ""}
                  </td>
                  <td style={{ padding: "12px 16px", fontSize: 12, color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
                    {formatClubDateTime(s.started_at)}
                  </td>
                  <td style={{ padding: "12px 16px", textAlign: "right" }}>
                    <span style={{ fontSize: 13, fontWeight: 700, fontFamily: "var(--font-mono)", color: "var(--text-primary)" }}>
                      ₹{s.amount}
                    </span>
                    {getSessionRemainingDue(s) > 0 && (s.cash_paid || 0) + (s.upi_paid || 0) > 0 && (
                      <div style={{ fontSize: 10.5, color: "var(--amber)", fontFamily: "var(--font-mono)" }}>
                        Paid ₹{(s.cash_paid || 0) + (s.upi_paid || 0)} · Due ₹{getSessionRemainingDue(s)}
                      </div>
                    )}
                  </td>
                  <td style={{ padding: "12px 16px" }}>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 500,
                        padding: "2px 7px",
                        borderRadius: "var(--r-xs)",
                        color: s.paid ? "var(--accent-primary)" : "var(--amber)",
                        background: s.paid ? "rgba(16, 185, 129, 0.1)" : "rgba(245, 158, 11, 0.1)",
                        border: `1px solid ${s.paid ? "rgba(16, 185, 129, 0.25)" : "rgba(245, 158, 11, 0.25)"}`,
                      }}
                    >
                      {s.paid
                        ? `Paid (${s.payment_method?.toUpperCase() || "CASH"})`
                        : s.payment_status === "Partially Paid"
                        ? `Partial (Due ₹${getSessionRemainingDue(s)})`
                        : s.status === "active"
                        ? "Active"
                        : "Unpaid (Udhar)"}
                    </span>
                  </td>
                  <td style={{ padding: "12px 16px", fontSize: 12, color: "var(--text-muted)" }}>
                    {s.created_by || "manager"}
                  </td>
                  <td style={{ padding: "12px 16px", textAlign: "right" }}>
                    <div style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                      {!s.paid && s.status === "completed" && getSessionRemainingDue(s) > 0 && (
                        <button
                          onClick={() => {
                            setSettleError(null);
                            setSettlingSession(s);
                            setSettleAmount(String(getSessionRemainingDue(s)));
                          }}
                          className="btn btn-primary"
                          style={{ height: 28, fontSize: 11, padding: "0 10px" }}
                        >
                          Settle Udhar
                        </button>
                      )}
                      {isOwner && ((s.cash_paid || 0) + (s.upi_paid || 0)) > 0 && (
                        <button
                          onClick={() => {
                            setSettleError(null);
                            setRefundingSession(s);
                            setRefundAmount(String((s.cash_paid || 0) + (s.upi_paid || 0)));
                            setRefundMethod((s.upi_paid || 0) > (s.cash_paid || 0) ? "upi" : "cash");
                            setRefundReason("");
                            setRefundCancel(false);
                          }}
                          className="btn"
                          style={{ height: 28, fontSize: 11, padding: "0 8px", color: "var(--danger)", borderColor: "rgba(239, 68, 68, 0.35)" }}
                        >
                          Refund
                        </button>
                      )}
                      {s.paid && !isOwner && <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Settled</span>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Settle Udhar Modal */}
      {settlingSession && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(6px)",
            zIndex: 99999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={() => setSettlingSession(null)}
        >
          <div
            className="glass-card"
            style={{
              width: "100%",
              maxWidth: 400,
              maxHeight: "calc(100dvh - 32px)",
              overflowY: "auto",
              background: "var(--bg-surface-raised)",
              border: "1px solid var(--border-default)",
              borderRadius: "var(--r-md)",
              padding: 24,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", marginBottom: 4 }}>
              Settle Udhar: {settlingSession.player}
            </h3>
            <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 12 }}>
              {settlingSession.table} · Remaining Due: ₹{getSessionRemainingDue(settlingSession)} (Total Bill: ₹{settlingSession.amount})
            </p>
            {settleError && (
              <div style={{ marginBottom: 12, padding: "8px 10px", borderRadius: "var(--r-xs)", background: "rgba(239, 68, 68, 0.12)", color: "var(--danger)", fontSize: 12 }}>
                {settleError}
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 18 }}>
              <div>
                <label style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>
                  Payment Mode
                </label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setSettleMethod("cash")}
                    className="btn"
                    style={{
                      height: 36,
                      background: settleMethod === "cash" ? "var(--bg-surface-hover)" : "var(--bg-surface-inset)",
                      border: settleMethod === "cash" ? "1px solid var(--accent-primary)" : "1px solid var(--border-default)",
                      color: settleMethod === "cash" ? "#FFFFFF" : "var(--text-secondary)",
                    }}
                  >
                    Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettleMethod("upi")}
                    className="btn"
                    style={{
                      height: 36,
                      background: settleMethod === "upi" ? "var(--bg-surface-hover)" : "var(--bg-surface-inset)",
                      border: settleMethod === "upi" ? "1px solid var(--accent-primary)" : "1px solid var(--border-default)",
                      color: settleMethod === "upi" ? "#FFFFFF" : "var(--text-secondary)",
                    }}
                  >
                    UPI / QR
                  </button>
                </div>
              </div>

              <div>
                <label style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>
                  Amount Collected (₹)
                </label>
                <input
                  type="number"
                  value={settleAmount}
                  onChange={(e) => setSettleAmount(e.target.value)}
                  style={{
                    width: "100%",
                    height: 36,
                    padding: "0 10px",
                    background: "var(--bg-surface-inset)",
                    border: "1px solid var(--border-default)",
                    borderRadius: "var(--r-xs)",
                    color: "var(--text-primary)",
                    fontSize: 13,
                    fontFamily: "var(--font-mono)",
                  }}
                />
              </div>

              {settleMethod === "upi" && (
                <div>
                  <label style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>
                    UPI Reference / UTR (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 423981092831"
                    value={settleReference}
                    onChange={(e) => setSettleReference(e.target.value)}
                    style={{
                      width: "100%",
                      height: 36,
                      padding: "0 10px",
                      background: "var(--bg-surface-inset)",
                      border: "1px solid var(--border-default)",
                      borderRadius: "var(--r-xs)",
                      color: "var(--text-primary)",
                      fontSize: 12,
                    }}
                  />
                </div>
              )}
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <button
                onClick={() => setSettlingSession(null)}
                className="btn"
                style={{ flex: 1, height: 36 }}
              >
                Cancel
              </button>
              <button
                onClick={handleSettleSubmit}
                disabled={isSubmitting}
                className="btn btn-primary"
                style={{ flex: 1, height: 36 }}
              >
                {isSubmitting ? "Settling..." : "Confirm Collection"}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Owner Refund / Cancel Modal */}
      {refundingSession && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(6px)",
            zIndex: 99999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={() => setRefundingSession(null)}
        >
          <div
            className="glass-card"
            style={{
              width: "100%",
              maxWidth: 420,
              background: "var(--bg-surface-raised)",
              border: "1px solid var(--border-default)",
              borderRadius: "var(--r-md)",
              padding: 24,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", marginBottom: 4 }}>
              Issue Refund: {refundingSession.player}
            </h3>
            <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 14 }}>
              {refundingSession.table} · Collected so far: ₹{(refundingSession.cash_paid || 0) + (refundingSession.upi_paid || 0)}
            </p>
            {settleError && (
              <div style={{ marginBottom: 12, padding: "8px 10px", borderRadius: "var(--r-xs)", background: "rgba(239, 68, 68, 0.12)", color: "var(--danger)", fontSize: 12 }}>
                {settleError}
              </div>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 18 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setRefundMethod("cash")}
                  className="btn"
                  style={{
                    height: 36,
                    border: refundMethod === "cash" ? "1px solid var(--accent-primary)" : "1px solid var(--border-default)",
                    color: refundMethod === "cash" ? "#fff" : "var(--text-secondary)",
                  }}
                >
                  Refund Cash
                </button>
                <button
                  type="button"
                  onClick={() => setRefundMethod("upi")}
                  className="btn"
                  style={{
                    height: 36,
                    border: refundMethod === "upi" ? "1px solid var(--accent-primary)" : "1px solid var(--border-default)",
                    color: refundMethod === "upi" ? "#fff" : "var(--text-secondary)",
                  }}
                >
                  Refund UPI
                </button>
              </div>
              <div>
                <label style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>
                  Refund Amount (₹)
                </label>
                <input
                  type="number"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  style={{
                    width: "100%",
                    height: 36,
                    padding: "0 10px",
                    background: "var(--bg-surface-inset)",
                    border: "1px solid var(--border-default)",
                    borderRadius: "var(--r-xs)",
                    color: "var(--text-primary)",
                    fontSize: 13,
                    fontFamily: "var(--font-mono)",
                  }}
                />
              </div>
              <div>
                <label style={{ fontSize: 11.5, color: "var(--text-secondary)", display: "block", marginBottom: 4 }}>
                  Reason
                </label>
                <input
                  type="text"
                  placeholder="e.g. Booking cancelled / customer overpaid"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  style={{
                    width: "100%",
                    height: 36,
                    padding: "0 10px",
                    background: "var(--bg-surface-inset)",
                    border: "1px solid var(--border-default)",
                    borderRadius: "var(--r-xs)",
                    color: "var(--text-primary)",
                    fontSize: 12,
                  }}
                />
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-secondary)", cursor: "pointer" }}>
                <input type="checkbox" checked={refundCancel} onChange={(e) => setRefundCancel(e.target.checked)} />
                <span>Also cancel / void this booking</span>
              </label>
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={() => setRefundingSession(null)} className="btn" style={{ flex: 1, height: 36 }}>
                Cancel
              </button>
              <button
                onClick={handleRefundSubmit}
                disabled={isSubmitting}
                className="btn"
                style={{ flex: 1, height: 36, background: "var(--danger)", borderColor: "var(--danger)", color: "#fff", fontWeight: 700 }}
              >
                {isSubmitting ? "Processing..." : "Confirm Refund"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
