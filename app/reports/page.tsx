"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Download,
  Calendar,
  ShieldAlert,
  RefreshCw,
  AlertCircle,
  TrendingUp,
  ReceiptIndianRupee,
  CreditCard,
  Layers,
} from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/lib/auth/AuthContext";
import { getFinancialReport } from "@/lib/turso/service";
import {
  getPresetDateRange,
  getClubTodayStr,
  formatClubDateTime,
  toClubDateStr,
  toClubBusinessDateStr,
  type ReportDatePreset,
} from "@/lib/timezone";
import type { FinancialReportResult } from "@/lib/types";

const PRESETS: { key: ReportDatePreset; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last7", label: "Last 7 Days" },
  { key: "last30", label: "Last 30 Days" },
  { key: "this_month", label: "This Month" },
  { key: "prev_month", label: "Previous Month" },
  { key: "custom", label: "Custom Range" },
];

const STORAGE_KEY = "levelup_reports_date_filter";

export default function ReportsPage() {
  const { isOwner } = useAuth();

  const initialDefault = getPresetDateRange("today");
  const [preset, setPreset] = useState<ReportDatePreset>("today");
  const [appliedStart, setAppliedStart] = useState<string>(initialDefault.startDate);
  const [appliedEnd, setAppliedEnd] = useState<string>(initialDefault.endDate);
  const [draftStart, setDraftStart] = useState<string>(initialDefault.startDate);
  const [draftEnd, setDraftEnd] = useState<string>(initialDefault.endDate);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  const [report, setReport] = useState<FinancialReportResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeLedgerTab, setActiveLedgerTab] = useState<"daily" | "transactions" | "expenses">("daily");

  // Restore saved preset / custom date range from URL query params or localStorage on mount
  useEffect(() => {
    let resolvedPreset: ReportDatePreset = "today";
    let resolvedStart = initialDefault.startDate;
    let resolvedEnd = initialDefault.endDate;

    try {
      const params = new URLSearchParams(window.location.search);
      const qPreset = params.get("range") as ReportDatePreset | null;
      const qStart = params.get("start");
      const qEnd = params.get("end");

      if (qPreset && PRESETS.some((p) => p.key === qPreset)) {
        resolvedPreset = qPreset;
        if (qPreset === "custom" && qStart && qEnd && /^\d{4}-\d{2}-\d{2}$/.test(qStart) && /^\d{4}-\d{2}-\d{2}$/.test(qEnd) && qStart <= qEnd) {
          resolvedStart = qStart;
          resolvedEnd = qEnd;
        } else if (qPreset !== "custom") {
          const r = getPresetDateRange(qPreset);
          resolvedStart = r.startDate;
          resolvedEnd = r.endDate;
        }
      } else {
        const storedRaw = localStorage.getItem(STORAGE_KEY);
        if (storedRaw) {
          const parsed = JSON.parse(storedRaw);
          if (parsed?.preset && PRESETS.some((p) => p.key === parsed.preset)) {
            resolvedPreset = parsed.preset;
            if (resolvedPreset === "custom" && parsed.start && parsed.end && parsed.start <= parsed.end) {
              resolvedStart = parsed.start;
              resolvedEnd = parsed.end;
            } else if (resolvedPreset !== "custom") {
              const r = getPresetDateRange(resolvedPreset);
              resolvedStart = r.startDate;
              resolvedEnd = r.endDate;
            }
          }
        }
      }
    } catch {
      // Fallback to today
    }

    setPreset(resolvedPreset);
    setAppliedStart(resolvedStart);
    setAppliedEnd(resolvedEnd);
    setDraftStart(resolvedStart);
    setDraftEnd(resolvedEnd);
    setInitialized(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persistFilterState = (nextPreset: ReportDatePreset, nextStart: string, nextEnd: string) => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ preset: nextPreset, start: nextStart, end: nextEnd })
      );
      const params = new URLSearchParams(window.location.search);
      params.set("range", nextPreset);
      if (nextPreset === "custom") {
        params.set("start", nextStart);
        params.set("end", nextEnd);
      } else {
        params.delete("start");
        params.delete("end");
      }
      const nextUrl = `${window.location.pathname}?${params.toString()}`;
      window.history.replaceState(null, "", nextUrl);
    } catch {
      // Ignore storage/history failures
    }
  };

  const loadReport = useCallback(async (startDate: string, endDate: string) => {
    if (!startDate || !endDate || startDate > endDate) return;
    setLoading(true);
    try {
      const res = await getFinancialReport({ startDate, endDate });
      setReport(res);
    } catch (err) {
      console.error("Failed to load financial report:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialized || !isOwner) return;
    loadReport(appliedStart, appliedEnd);

    const handleSync = () => loadReport(appliedStart, appliedEnd);
    window.addEventListener("levelup_floor_update", handleSync);
    return () => window.removeEventListener("levelup_floor_update", handleSync);
  }, [initialized, isOwner, appliedStart, appliedEnd, loadReport]);

  const handleSelectPreset = (nextPreset: ReportDatePreset) => {
    setFilterError(null);
    setPreset(nextPreset);
    if (nextPreset === "custom") {
      return;
    }
    const range = getPresetDateRange(nextPreset);
    setDraftStart(range.startDate);
    setDraftEnd(range.endDate);
    setAppliedStart(range.startDate);
    setAppliedEnd(range.endDate);
    persistFilterState(nextPreset, range.startDate, range.endDate);
  };

  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftStart || !draftEnd) {
      setFilterError("Please select both Start Date and End Date.");
      return;
    }
    if (draftStart > draftEnd) {
      setFilterError("Start date cannot be after End date.");
      return;
    }
    setFilterError(null);
    setPreset("custom");
    setAppliedStart(draftStart);
    setAppliedEnd(draftEnd);
    persistFilterState("custom", draftStart, draftEnd);
  };

  // Strict Owner Access Guard
  if (!isOwner) {
    return (
      <div
        className="glass-card"
        style={{
          padding: "48px 24px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          gap: 16,
          maxWidth: 500,
          margin: "60px auto",
        }}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: "50%",
            background: "rgba(239, 68, 68, 0.12)",
            color: "var(--danger)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ShieldAlert size={24} />
        </div>
        <h2 style={{ fontSize: 18, fontWeight: 700, color: "var(--text-primary)" }}>
          Owner Access Required
        </h2>
        <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5, margin: 0 }}>
          Financial auditing, revenue reports, and club expenditure analysis are restricted to the Club Owner.
        </p>
        <Link href="/">
          <button className="btn btn-primary" style={{ marginTop: 8 }}>
            Return to Live Floor
          </button>
        </Link>
      </div>
    );
  }

  const totalRevenue = report?.totalRevenue ?? 0;
  const cashCollected = report?.cashCollected ?? 0;
  const digitalCollected = report?.digitalCollected ?? 0;
  const totalRefunds = report?.totalRefunds ?? 0;
  const totalExpenses = report?.totalExpenses ?? 0;
  const netProfit = report?.netProfit ?? 0;
  const totalBilled = report?.totalBilled ?? 0;
  const pendingUdhar = report?.pendingUdharInRange ?? 0;
  const bookingsCount = report?.bookingsCount ?? 0;
  const transactionCount = report?.transactionCount ?? 0;
  const dailyRows = report?.dailyBreakdown ?? [];
  const transactions = report?.transactions ?? [];
  const expenses = report?.expenses ?? [];
  const categoryStats = report?.categoryBreakdown ?? {
    Royal: { count: 0, billed: 0, collected: 0 },
    Snooker: { count: 0, billed: 0, collected: 0 },
    Pool: { count: 0, billed: 0, collected: 0 },
  };

  // Max value for chart scaling
  const maxDailyMetric = Math.max(
    1,
    ...dailyRows.map((d) => Math.max(d.revenue, d.expenses))
  );

  // Export reconciled report CSV
  const handleExportCSV = () => {
    if (!report) return;
    const headers = [
      "Date (IST)",
      "Bookings",
      "Transactions",
      "Cash Collected (INR)",
      "UPI Collected (INR)",
      "Refunds (INR)",
      "Total Revenue (INR)",
      "Total Expenses (INR)",
      "Net Profit (INR)",
    ];
    const rows = report.dailyBreakdown.map((d) => [
      d.date,
      d.bookingsCount,
      d.transactionCount,
      d.cashRevenue,
      d.digitalRevenue,
      d.refunds,
      d.revenue,
      d.expenses,
      d.netProfit,
    ]);
    rows.push([
      "TOTAL",
      bookingsCount,
      transactionCount,
      cashCollected,
      digitalCollected,
      totalRefunds,
      totalRevenue,
      totalExpenses,
      netProfit,
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `LevelUp_Report_${appliedStart}_to_${appliedEnd}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow" style={{ marginBottom: 4 }}>
            <span>Financial Oversight · Business Day 08:00 AM–02:59 AM IST (03:00–07:59 AM same day · {report?.timezone || "Asia/Kolkata"})</span>
          </div>
          <h1>Club Financial Reports</h1>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => {
              if (preset !== "custom") {
                const range = getPresetDateRange(preset);
                setDraftStart(range.startDate);
                setDraftEnd(range.endDate);
                setAppliedStart(range.startDate);
                setAppliedEnd(range.endDate);
                persistFilterState(preset, range.startDate, range.endDate);
                loadReport(range.startDate, range.endDate);
              } else {
                loadReport(appliedStart, appliedEnd);
              }
            }}
            className="btn"
            style={{ height: 32, fontSize: 12, gap: 6 }}
            disabled={loading}
          >
            <RefreshCw size={13} style={loading ? { animation: "spin 0.8s linear infinite" } : undefined} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            className="btn btn-primary"
            style={{ height: 32, fontSize: 12, gap: 6 }}
            disabled={!report}
          >
            <Download size={13} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Date-Range Filter Bar (Presets + Custom Range) */}
      <div className="glass-card" style={{ padding: "14px 18px", marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          {/* Presets */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <Calendar size={14} style={{ color: "var(--accent-primary)", marginRight: 2 }} />
            {PRESETS.map((p) => {
              const active = preset === p.key;
              return (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => handleSelectPreset(p.key)}
                  style={{
                    all: "unset",
                    padding: "5px 11px",
                    borderRadius: "var(--r-xs)",
                    fontSize: 11.5,
                    fontWeight: active ? 700 : 500,
                    color: active ? "#030806" : "var(--text-secondary)",
                    background: active ? "var(--accent-primary)" : "var(--bg-surface-inset)",
                    border: active ? "1px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                    cursor: "pointer",
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          {/* Active Window Badge */}
          <div style={{ fontSize: 11.5, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
            Showing: <strong style={{ color: "var(--text-primary)" }}>{appliedStart}</strong> to{" "}
            <strong style={{ color: "var(--text-primary)" }}>{appliedEnd}</strong>
          </div>
        </div>

        {/* Custom Start & End Date Inputs */}
        <form
          onSubmit={handleApplyCustomRange}
          style={{
            marginTop: 12,
            paddingTop: 12,
            borderTop: "1px solid var(--border-subtle)",
            display: "flex",
            gap: 10,
            alignItems: "flex-end",
            flexWrap: "wrap",
          }}
        >
          <div>
            <label style={{ display: "block", fontSize: 10.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 4 }}>
              Start Date
            </label>
            <input
              type="date"
              value={draftStart}
              max={getClubTodayStr()}
              onChange={(e) => {
                setDraftStart(e.target.value);
                setPreset("custom");
                setFilterError(null);
              }}
              style={{
                height: 34,
                padding: "0 10px",
                background: "var(--bg-surface-inset)",
                border: "1px solid var(--border-default)",
                borderRadius: "var(--r-xs)",
                color: "var(--text-primary)",
                fontSize: 12.5,
                fontFamily: "var(--font-mono)",
              }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: 10.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 4 }}>
              End Date (Inclusive)
            </label>
            <input
              type="date"
              value={draftEnd}
              max={getClubTodayStr()}
              onChange={(e) => {
                setDraftEnd(e.target.value);
                setPreset("custom");
                setFilterError(null);
              }}
              style={{
                height: 34,
                padding: "0 10px",
                background: "var(--bg-surface-inset)",
                border: "1px solid var(--border-default)",
                borderRadius: "var(--r-xs)",
                color: "var(--text-primary)",
                fontSize: 12.5,
                fontFamily: "var(--font-mono)",
              }}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ height: 34, padding: "0 16px", fontSize: 12, fontWeight: 700 }}
            disabled={loading}
          >
            Apply Filter
          </button>

          {filterError && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--danger)", fontSize: 12, fontWeight: 600 }}>
              <AlertCircle size={14} />
              <span>{filterError}</span>
            </div>
          )}
        </form>
      </div>

      {/* KPI Cards (Strictly from Actual Collected Payments & Recorded Expenses) */}
      <div className="grid-4" style={{ marginBottom: 24 }}>
        <div className="glass-card" style={{ padding: "16px 18px" }}>
          <div className="eyebrow" style={{ marginBottom: 4 }}>Actual Revenue Collected</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-mono)" }}>
            ₹{totalRevenue.toLocaleString("en-IN")}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
            Cash ₹{cashCollected.toLocaleString("en-IN")} · UPI ₹{digitalCollected.toLocaleString("en-IN")}
            {totalRefunds > 0 ? ` · Refunds -₹${totalRefunds.toLocaleString("en-IN")}` : ""}
          </div>
        </div>

        <div className="glass-card" style={{ padding: "16px 18px" }}>
          <div className="eyebrow" style={{ marginBottom: 4 }}>Total Expenses</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--amber)", fontFamily: "var(--font-mono)" }}>
            ₹{totalExpenses.toLocaleString("en-IN")}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
            {expenses.length} recorded expense {expenses.length === 1 ? "entry" : "entries"}
          </div>
        </div>

        <div className="glass-card" style={{ padding: "16px 18px" }}>
          <div className="eyebrow" style={{ color: netProfit >= 0 ? "var(--accent-primary)" : "var(--danger)", marginBottom: 4 }}>
            Net Profit
          </div>
          <div
            style={{
              fontSize: 26,
              fontWeight: 700,
              color: netProfit >= 0 ? "var(--accent-primary)" : "var(--danger)",
              fontFamily: "var(--font-mono)",
            }}
          >
            {netProfit < 0 ? "-" : ""}₹{Math.abs(netProfit).toLocaleString("en-IN")}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
            Revenue minus Expenses
          </div>
        </div>

        <div className="glass-card" style={{ padding: "16px 18px" }}>
          <div className="eyebrow" style={{ marginBottom: 4 }}>Bookings &amp; Pending Udhar</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-mono)" }}>
            {bookingsCount} <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-muted)" }}>({transactionCount} tx)</span>
          </div>
          <div style={{ fontSize: 11, color: "var(--amber)", marginTop: 4 }}>
            Billed ₹{totalBilled.toLocaleString("en-IN")} · Uncollected Udhar: ₹{pendingUdhar.toLocaleString("en-IN")}
          </div>
        </div>
      </div>

      {/* Category Performance & Payment Channels + Visual Chart */}
      <div className="grid-2" style={{ marginBottom: 24 }}>
        <div className="glass-card" style={{ padding: 18 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 14 }}>
            Category Yield &amp; Volume ({appliedStart} → {appliedEnd})
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {Object.entries(categoryStats).map(([cat, val]) => (
              <div
                key={cat}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "10px 12px",
                  background: "var(--bg-surface-inset)",
                  borderRadius: "var(--r-xs)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text-primary)" }}>{cat}</div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{val.count} sessions started</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 14, fontWeight: 700, fontFamily: "var(--font-mono)", color: "var(--accent-primary)" }}>
                    ₹{val.collected.toLocaleString("en-IN")}
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>Billed: ₹{val.billed.toLocaleString("en-IN")}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-card" style={{ padding: 18 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 14 }}>
            Payment Collection Breakdown
          </h3>
          <div style={{ marginBottom: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 6 }}>
              <span style={{ color: "var(--text-secondary)" }}>Cash vs Digital (UPI)</span>
              <span style={{ fontFamily: "var(--font-mono)", color: "var(--text-primary)" }}>
                {cashCollected + digitalCollected > 0
                  ? `${Math.round((digitalCollected / (cashCollected + digitalCollected)) * 100)}% Digital`
                  : "0%"}
              </span>
            </div>
            <div
              style={{
                height: 10,
                borderRadius: 5,
                background: "var(--bg-surface-inset)",
                overflow: "hidden",
                display: "flex",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div
                style={{
                  width: `${cashCollected + digitalCollected > 0 ? (cashCollected / (cashCollected + digitalCollected)) * 100 : 0}%`,
                  background: "#F59E0B",
                }}
              />
              <div
                style={{
                  width: `${cashCollected + digitalCollected > 0 ? (digitalCollected / (cashCollected + digitalCollected)) * 100 : 0}%`,
                  background: "var(--accent-primary)",
                }}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, fontSize: 12, fontFamily: "var(--font-mono)" }}>
              <span style={{ color: "#F59E0B" }}>Cash: ₹{cashCollected.toLocaleString("en-IN")}</span>
              <span style={{ color: "var(--accent-primary)" }}>UPI / QR: ₹{digitalCollected.toLocaleString("en-IN")}</span>
            </div>
          </div>

          {/* Mini Daily Revenue vs Expense Visual Bars (Recent up to 14 days in range) */}
          <div style={{ paddingTop: 12, borderTop: "1px solid var(--border-subtle)" }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 8 }}>
              Daily Revenue vs Expenses Trend
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 74, overflowX: "auto", paddingBottom: 4 }}>
              {[...dailyRows]
                .slice(0, 14)
                .reverse()
                .map((d) => {
                  const revH = Math.round((Math.max(0, d.revenue) / maxDailyMetric) * 52);
                  const expH = Math.round((Math.max(0, d.expenses) / maxDailyMetric) * 52);
                  return (
                    <div
                      key={d.date}
                      title={`${d.date} | Rev: ₹${d.revenue} | Exp: ₹${d.expenses} | Net: ₹${d.netProfit}`}
                      style={{
                        flex: "1 0 22px",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 3,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 54 }}>
                        <div style={{ width: 7, height: Math.max(2, revH), background: "var(--accent-primary)", borderRadius: 2 }} />
                        <div style={{ width: 7, height: Math.max(2, expH), background: "var(--amber)", borderRadius: 2 }} />
                      </div>
                      <span style={{ fontSize: 9, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                        {d.date.slice(5)}
                      </span>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      </div>

      {/* Ledger Tabs: Day-wise Summary | Included Transactions | Included Expenses */}
      <div className="glass-card" style={{ padding: 0, overflow: "hidden" }}>
        <div
          style={{
            padding: "12px 18px",
            borderBottom: "1px solid var(--border-subtle)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => setActiveLedgerTab("daily")}
              className="btn"
              style={{
                height: 30,
                fontSize: 12,
                gap: 6,
                background: activeLedgerTab === "daily" ? "var(--bg-surface-raised)" : "transparent",
                borderColor: activeLedgerTab === "daily" ? "var(--accent-primary)" : "var(--border-subtle)",
                color: activeLedgerTab === "daily" ? "var(--accent-primary)" : "var(--text-secondary)",
              }}
            >
              <TrendingUp size={13} />
              <span>Day-wise Revenue &amp; Expenses ({dailyRows.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveLedgerTab("transactions")}
              className="btn"
              style={{
                height: 30,
                fontSize: 12,
                gap: 6,
                background: activeLedgerTab === "transactions" ? "var(--bg-surface-raised)" : "transparent",
                borderColor: activeLedgerTab === "transactions" ? "var(--accent-primary)" : "var(--border-subtle)",
                color: activeLedgerTab === "transactions" ? "var(--accent-primary)" : "var(--text-secondary)",
              }}
            >
              <CreditCard size={13} />
              <span>Transactions Included ({transactions.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveLedgerTab("expenses")}
              className="btn"
              style={{
                height: 30,
                fontSize: 12,
                gap: 6,
                background: activeLedgerTab === "expenses" ? "var(--bg-surface-raised)" : "transparent",
                borderColor: activeLedgerTab === "expenses" ? "var(--amber)" : "var(--border-subtle)",
                color: activeLedgerTab === "expenses" ? "var(--amber)" : "var(--text-secondary)",
              }}
            >
              <ReceiptIndianRupee size={13} />
              <span>Expenses Included ({expenses.length})</span>
            </button>
          </div>

          <span style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
            <Layers size={12} style={{ display: "inline", marginRight: 4, verticalAlign: "middle" }} />
            Reconciled Net Profit = ₹{totalRevenue.toLocaleString("en-IN")} − ₹{totalExpenses.toLocaleString("en-IN")} = ₹{netProfit.toLocaleString("en-IN")}
          </span>
        </div>

        {/* Tab 1: Day-wise Revenue & Expenses Table */}
        {activeLedgerTab === "daily" && (
          <div style={{ overflowX: "auto" }}>
            <table className="ledger-table" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: "var(--bg-surface-inset)", borderBottom: "1px solid var(--border-subtle)" }}>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Date (IST)</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Bookings</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Transactions</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Cash</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>UPI / Digital</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Daily Revenue</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Daily Expenses</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Net Profit</th>
                </tr>
              </thead>
              <tbody>
                {dailyRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ padding: "36px 16px", textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
                      No activity in selected range.
                    </td>
                  </tr>
                ) : (
                  <>
                    {dailyRows.map((d) => (
                      <tr key={d.date} style={{ borderBottom: "1px solid var(--border-subtle)" }} className="table-row-hover">
                        <td style={{ padding: "10px 14px", fontFamily: "var(--font-mono)", fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)" }}>
                          {d.date}
                        </td>
                        <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-secondary)" }}>
                          {d.bookingsCount}
                        </td>
                        <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-secondary)" }}>
                          {d.transactionCount}
                        </td>
                        <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-secondary)" }}>
                          ₹{d.cashRevenue.toLocaleString("en-IN")}
                        </td>
                        <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-secondary)" }}>
                          ₹{d.digitalRevenue.toLocaleString("en-IN")}
                        </td>
                        <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12.5, fontWeight: 700, color: "var(--text-primary)" }}>
                          ₹{d.revenue.toLocaleString("en-IN")}
                        </td>
                        <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12.5, fontWeight: 600, color: "var(--amber)" }}>
                          ₹{d.expenses.toLocaleString("en-IN")}
                        </td>
                        <td
                          style={{
                            padding: "10px 14px",
                            textAlign: "right",
                            fontFamily: "var(--font-mono)",
                            fontSize: 12.5,
                            fontWeight: 800,
                            color: d.netProfit >= 0 ? "var(--accent-primary)" : "var(--danger)",
                          }}
                        >
                          {d.netProfit < 0 ? "-" : ""}₹{Math.abs(d.netProfit).toLocaleString("en-IN")}
                        </td>
                      </tr>
                    ))}
                    <tr style={{ background: "var(--bg-surface-inset)", borderTop: "1.5px solid var(--border-default)" }}>
                      <td style={{ padding: "11px 14px", fontSize: 12, fontWeight: 800, color: "var(--text-primary)" }}>Period Total</td>
                      <td style={{ padding: "11px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700 }}>{bookingsCount}</td>
                      <td style={{ padding: "11px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700 }}>{transactionCount}</td>
                      <td style={{ padding: "11px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700 }}>₹{cashCollected.toLocaleString("en-IN")}</td>
                      <td style={{ padding: "11px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700 }}>₹{digitalCollected.toLocaleString("en-IN")}</td>
                      <td style={{ padding: "11px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 800, color: "var(--text-primary)" }}>₹{totalRevenue.toLocaleString("en-IN")}</td>
                      <td style={{ padding: "11px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 800, color: "var(--amber)" }}>₹{totalExpenses.toLocaleString("en-IN")}</td>
                      <td style={{ padding: "11px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 800, color: netProfit >= 0 ? "var(--accent-primary)" : "var(--danger)" }}>
                        {netProfit < 0 ? "-" : ""}₹{Math.abs(netProfit).toLocaleString("en-IN")}
                      </td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 2: Transactions Included in Revenue */}
        {activeLedgerTab === "transactions" && (
          <div style={{ overflowX: "auto" }}>
            <table className="ledger-table" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: "var(--bg-surface-inset)", borderBottom: "1px solid var(--border-subtle)" }}>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Date &amp; Time (IST)</th>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Player / Payer</th>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Table / Item</th>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Type &amp; Mode</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Cash</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>UPI</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Net Collected</th>
                </tr>
              </thead>
              <tbody>
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: "36px 16px", textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
                      No collected payment transactions in selected period.
                    </td>
                  </tr>
                ) : (
                  transactions.map((t) => (
                    <tr key={t.id} style={{ borderBottom: "1px solid var(--border-subtle)" }} className="table-row-hover">
                      <td style={{ padding: "10px 14px", fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--text-secondary)" }}>
                        <div>{toClubDateStr(t.recorded_at)}</div>
                        <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{formatClubDateTime(t.recorded_at)}</div>
                        {toClubBusinessDateStr(t.recorded_at) !== toClubDateStr(t.recorded_at) && (
                          <div style={{ fontSize: 9.5, color: "var(--accent-primary)", marginTop: 2 }}>
                            Report Day: {toClubBusinessDateStr(t.recorded_at)}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "10px 14px", fontSize: 12.5 }}>
                        <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>{t.customer_name || "Walk-in"}</div>
                        {t.loser_name && t.loser_name !== t.customer_name && (
                          <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>Payer: {t.loser_name}</div>
                        )}
                      </td>
                      <td style={{ padding: "10px 14px", fontSize: 12, color: "var(--text-secondary)" }}>
                        {t.table_name || "Table"} {t.game_type ? `(${t.game_type})` : ""}
                      </td>
                      <td style={{ padding: "10px 14px" }}>
                        <span
                          className="badge"
                          style={{
                            fontSize: 10.5,
                            textTransform: "uppercase",
                            color: t.transaction_type === "refund" ? "var(--danger)" : "var(--accent-primary)",
                            background: t.transaction_type === "refund" ? "rgba(239, 68, 68, 0.12)" : "rgba(16, 185, 129, 0.1)",
                          }}
                        >
                          {t.transaction_type.replace("_", " ")} · {t.payment_method}
                        </span>
                      </td>
                      <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                        ₹{t.cash_amount.toLocaleString("en-IN")}
                      </td>
                      <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                        ₹{t.upi_amount.toLocaleString("en-IN")}
                      </td>
                      <td
                        style={{
                          padding: "10px 14px",
                          textAlign: "right",
                          fontFamily: "var(--font-mono)",
                          fontWeight: 700,
                          fontSize: 12.5,
                          color: t.amount < 0 ? "var(--danger)" : "var(--text-primary)",
                        }}
                      >
                        {t.amount < 0 ? "-" : ""}₹{Math.abs(t.amount).toLocaleString("en-IN")}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Expenses Included in Period */}
        {activeLedgerTab === "expenses" && (
          <div style={{ overflowX: "auto" }}>
            <table className="ledger-table" style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: "var(--bg-surface-inset)", borderBottom: "1px solid var(--border-subtle)" }}>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Date</th>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Title &amp; Category</th>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Paid To</th>
                  <th style={{ textAlign: "left", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Method</th>
                  <th style={{ textAlign: "right", padding: "10px 14px", fontSize: 11, textTransform: "uppercase", color: "var(--text-muted)" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {expenses.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: "36px 16px", textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
                      No club expenses recorded in selected period.
                    </td>
                  </tr>
                ) : (
                  expenses.map((exp) => (
                    <tr key={exp.id} style={{ borderBottom: "1px solid var(--border-subtle)" }} className="table-row-hover">
                      <td style={{ padding: "10px 14px", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-secondary)" }}>
                        {exp.expense_date}
                      </td>
                      <td style={{ padding: "10px 14px" }}>
                        <div style={{ fontWeight: 600, fontSize: 12.5, color: "var(--text-primary)" }}>{exp.title}</div>
                        <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{exp.category}</div>
                      </td>
                      <td style={{ padding: "10px 14px", fontSize: 12, color: "var(--text-secondary)" }}>{exp.paid_to}</td>
                      <td style={{ padding: "10px 14px", fontSize: 11.5, textTransform: "uppercase", fontFamily: "var(--font-mono)" }}>
                        {exp.payment_method}
                      </td>
                      <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--font-mono)", fontWeight: 700, color: "var(--amber)" }}>
                        ₹{exp.amount.toLocaleString("en-IN")}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
