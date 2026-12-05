"use client";

import { useState, useEffect } from "react";
import type { ClubTable, TablePricing, TableKind } from "@/lib/types";
import { startFloorSession, getTablePricing } from "@/lib/turso/service";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  Play,
  X,
  User,
  Phone,
  Clock,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Users,
} from "lucide-react";

interface StartSessionModalProps {
  table: ClubTable | null;
  pricingList?: TablePricing[];
  initialGameType?: "Standard" | "RD" | "Shuffle";
  onClose: () => void;
  onSessionStarted: () => void;
}

export function StartSessionModal({
  table,
  pricingList = [],
  initialGameType,
  onClose,
  onSessionStarted,
}: StartSessionModalProps) {
  const { user } = useAuth();
  const [playerName, setPlayerName] = useState("");
  const [phone, setPhone] = useState("");
  const [playerCount, setPlayerCount] = useState<number>(2);
  const [durationChoice, setDurationChoice] = useState<"30m" | "1h">("30m");
  const [gameType, setGameType] = useState<"Standard" | "RD" | "Shuffle">(initialGameType || "Standard");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync initialGameType if passed or changes
  useEffect(() => {
    if (initialGameType) {
      setGameType(initialGameType);
    } else {
      setGameType("Standard");
    }
  }, [initialGameType, table?.id]);

  // Keyboard shortcut: Escape to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const [livePricing, setLivePricing] = useState<TablePricing[]>(pricingList);

  useEffect(() => {
    if (pricingList && pricingList.length > 0) {
      setLivePricing(pricingList);
    }
    // Always fetch latest saved rates directly from Turso when modal opens / table changes
    if (table?.id) {
      getTablePricing().then((data) => {
        if (data && data.length > 0) setLivePricing(data);
      });
    }
  }, [pricingList, table?.id]);

  if (!table) return null;

  const isRoyal = table.kind === "Royal";
  const isSnooker = table.kind === "Snooker";
  const hasGameCategories = isRoyal || isSnooker; // Sab me 3 categories hai, Khali pool chodke

  // Royal specific pricing for 3 categories
  const royalStandardRates = livePricing.find((p) => p.category === "Royal") || { rate_30m: 300, rate_60m: 500, slot1_mins: 30, slot2_mins: 60 };
  const royalRDRates = livePricing.find((p) => p.category === "Royal_RD") || royalStandardRates;
  const royalShuffleRates = livePricing.find((p) => p.category === "Royal_Shuffle") || {
    rate_30m: Math.round(royalStandardRates.rate_30m * 1.15),
    rate_60m: Math.round(royalStandardRates.rate_60m * 1.2),
    slot1_mins: royalStandardRates.slot1_mins || 30,
    slot2_mins: royalStandardRates.slot2_mins || 60,
  };

  // Snooker specific pricing for 3 categories
  const snookerStandardRates = livePricing.find((p) => p.category === "Snooker") || { rate_30m: 200, rate_60m: 350, slot1_mins: 30, slot2_mins: 60 };
  const snookerRDRates = livePricing.find((p) => p.category === "Snooker_RD") || snookerStandardRates;
  const snookerShuffleRates = livePricing.find((p) => p.category === "Snooker_Shuffle") || {
    rate_30m: Math.round(snookerStandardRates.rate_30m * 1.25),
    rate_60m: Math.round(snookerStandardRates.rate_60m * 1.15),
    slot1_mins: snookerStandardRates.slot1_mins || 30,
    slot2_mins: snookerStandardRates.slot2_mins || 60,
  };

  // Pool pricing (single category: Khali pool chodke)
  const poolRates = livePricing.find((p) => p.category === "Pool") || { rate_30m: 150, rate_60m: 250, slot1_mins: 30, slot2_mins: 60 };

  // Active pricing for this match
  let pricing: { rate_30m: number; rate_60m: number; slot1_mins?: number; slot2_mins?: number };
  if (isRoyal) {
    pricing = gameType === "Shuffle" ? royalShuffleRates : (gameType === "RD" ? royalRDRates : royalStandardRates);
  } else if (isSnooker) {
    pricing = gameType === "Shuffle" ? snookerShuffleRates : (gameType === "RD" ? snookerRDRates : snookerStandardRates);
  } else {
    pricing = poolRates;
  }

  const slot1Mins = pricing.slot1_mins || 30;
  const slot2Mins = pricing.slot2_mins || 60;

  // Extra player surcharge: 2 players included; every player > 2 charged +₹10 each
  const extraPlayers = Math.max(0, playerCount - 2);
  const extraPlayerFee = extraPlayers * 10;

  const basePrice = durationChoice === "30m" ? pricing.rate_30m : pricing.rate_60m;
  const currentPrice = basePrice + extraPlayerFee;

  const handleStartMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playerName.trim()) {
      setErrorMsg("Please enter the primary player / customer name.");
      return;
    }

    if (phone.trim() && !/^[0-9+\s-]{7,15}$/.test(phone.trim())) {
      setErrorMsg("Please enter a valid phone number or leave it blank.");
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    const chosenDurationMins = durationChoice === "1h" ? slot2Mins : slot1Mins;

    const res = await startFloorSession({
      tableId: table.id,
      tableName: table.name,
      tableKind: table.kind,
      gameType: hasGameCategories ? gameType : undefined,
      playerName: playerName.trim(),
      phone: phone.trim() || undefined,
      durationChoice,
      rateSnapshot: currentPrice,
      managerName: user?.username || "manager",
      playerCount,
      durationMinutes: chosenDurationMins,
      extraPlayerFee,
    });

    if (res.success) {
      if (typeof window !== "undefined" && res.sessionId) {
        window.dispatchEvent(
          new CustomEvent("levelup_local_session_started", {
            detail: { sessionId: res.sessionId },
          })
        );
      }
      onSessionStarted();
      onClose();
    } else {
      setErrorMsg(res.error || "Failed to start match.");
    }
    setIsSubmitting(false);
  };

  return (
    <div
      className="modal-overlay"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.8)",
        backdropFilter: "blur(8px)",
        zIndex: 99999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="glass-card modal-sheet"
        style={{
          width: "100%",
          maxWidth: 480,
          maxHeight: "calc(100dvh - 32px)",
          overflowY: "auto",
          background: "var(--bg-surface-raised)",
          border: "1px solid var(--border-default)",
          borderRadius: "var(--r-md)",
          boxShadow: "0 24px 48px rgba(0, 0, 0, 0.8)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 18 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="eyebrow eyebrow-accent">New Arena Match</span>
              <span className="badge" style={{ fontSize: 10, padding: "2px 6px" }}>
                {table.kind}
              </span>
            </div>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: "var(--text-primary)", marginTop: 2 }}>
              {table.name}
            </h2>
          </div>
          <button onClick={onClose} style={{ all: "unset", color: "var(--text-muted)", cursor: "pointer" }}>
            <X size={18} />
          </button>
        </div>

        {errorMsg && (
          <div
            style={{
              marginBottom: 16,
              padding: "10px 14px",
              borderRadius: "var(--r-xs)",
              background: "rgba(239, 68, 68, 0.12)",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              color: "var(--danger)",
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontSize: 12.5,
              fontWeight: 600,
            }}
          >
            <AlertCircle size={15} />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleStartMatch} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Step A: Player Details */}
          <div>
            <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
              Primary Customer / Player Name <span style={{ color: "var(--accent-primary)" }}>*</span>
            </label>
            <div style={{ position: "relative" }}>
              <User size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
              <input
                required
                autoFocus
                placeholder="e.g. Rahul Sharma"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                style={{
                  width: "100%",
                  height: 38,
                  paddingLeft: 32,
                  paddingRight: 10,
                  background: "var(--bg-surface-inset)",
                  border: "1px solid var(--border-default)",
                  borderRadius: "var(--r-xs)",
                  color: "var(--text-primary)",
                  fontSize: 13.5,
                  fontWeight: 600,
                }}
              />
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
                Phone Number (Optional)
              </label>
              <div style={{ position: "relative" }}>
                <Phone size={13} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
                <input
                  type="tel"
                  placeholder="e.g. 98765 43210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  style={{
                    width: "100%",
                    height: 38,
                    paddingLeft: 32,
                    paddingRight: 10,
                    background: "var(--bg-surface-inset)",
                    border: "1px solid var(--border-default)",
                    borderRadius: "var(--r-xs)",
                    color: "var(--text-primary)",
                    fontSize: 13,
                    fontFamily: "var(--font-mono)",
                  }}
                />
              </div>
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <label style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)" }}>
                  Players
                </label>
                {extraPlayers > 0 && (
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      color: "var(--accent-primary)",
                      background: "rgba(0, 199, 138, 0.12)",
                      padding: "1px 6px",
                      borderRadius: "var(--r-xs)",
                      border: "1px solid rgba(0, 199, 138, 0.3)",
                    }}
                  >
                    +{extraPlayers} Extra (+₹{extraPlayerFee})
                  </span>
                )}
              </div>
              <div
                style={{
                  display: "flex",
                  height: 38,
                  background: "var(--bg-surface-inset)",
                  border: "1px solid var(--border-default)",
                  borderRadius: "var(--r-xs)",
                  padding: "2px",
                  gap: 2,
                }}
              >
                {[1, 2, 3, 4, 5, 6].map((count) => (
                  <button
                    key={count}
                    type="button"
                    onClick={() => setPlayerCount(count)}
                    style={{
                      all: "unset",
                      flex: 1,
                      textAlign: "center",
                      borderRadius: "var(--r-xs)",
                      fontSize: 12,
                      fontWeight: playerCount === count ? 700 : 500,
                      color: playerCount === count ? "var(--text-primary)" : "var(--text-muted)",
                      background: playerCount === count ? "var(--bg-surface-raised)" : "transparent",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {count}P
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Surcharge Notice if extra players (>2) */}
          {playerCount > 2 && (
            <div
              style={{
                fontSize: 11,
                color: "var(--text-secondary)",
                background: "rgba(0, 199, 138, 0.08)",
                border: "1px solid rgba(0, 199, 138, 0.2)",
                padding: "6px 10px",
                borderRadius: "var(--r-xs)",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <span>💡</span>
              <span>
                Standard base tariff is for 2 players. ₹10/player added for <strong>{extraPlayers} extra {extraPlayers === 1 ? "player" : "players"}</strong> (+₹{extraPlayerFee}).
              </span>
            </div>
          )}

          {/* Game Mode Option (Standard, RD, or Shuffle) — "Sab me 3 categories hai, Khali pool chodke" */}
          {hasGameCategories && (
            <div style={{ background: "var(--bg-surface-inset)", padding: 12, borderRadius: "var(--r-sm)", border: "1px solid var(--border-default)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <label style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                  Select {table.kind} Game Mode <span style={{ color: "var(--accent-primary)" }}>*</span>
                </label>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Different pricing applies</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                {/* 1. Standard Option */}
                {(() => {
                  const stdRates = isRoyal ? royalStandardRates : snookerStandardRates;
                  const isSel = gameType === "Standard";
                  return (
                    <button
                      type="button"
                      onClick={() => setGameType("Standard")}
                      style={{
                        all: "unset",
                        padding: "10px 10px",
                        borderRadius: "var(--r-xs)",
                        background: isSel ? "rgba(168, 85, 247, 0.14)" : "var(--bg-surface)",
                        border: isSel ? "2px solid #A855F7" : "1px solid var(--border-subtle)",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "space-between",
                        gap: 4,
                        transition: "all 0.15s ease",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <span style={{ fontSize: 12.5, fontWeight: 800, color: "var(--text-primary)" }}>
                            {isRoyal ? "Royal" : "Snooker"}
                          </span>
                        </div>
                        {isSel && <CheckCircle2 size={14} color="#A855F7" />}
                      </div>
                      <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                        ₹{stdRates.rate_30m}/{stdRates.slot1_mins || 30}m · ₹{stdRates.rate_60m}/{stdRates.slot2_mins || 60}m
                      </div>
                    </button>
                  );
                })()}

                {/* 2. RD Option */}
                {(() => {
                  const rdRates = isRoyal ? royalRDRates : snookerRDRates;
                  const isSel = gameType === "RD";
                  return (
                    <button
                      type="button"
                      onClick={() => setGameType("RD")}
                      style={{
                        all: "unset",
                        padding: "10px 10px",
                        borderRadius: "var(--r-xs)",
                        background: isSel ? "rgba(16, 185, 129, 0.14)" : "var(--bg-surface)",
                        border: isSel ? "2px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "space-between",
                        gap: 4,
                        transition: "all 0.15s ease",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <span style={{ fontSize: 12.5, fontWeight: 800, color: "var(--text-primary)" }}>RD</span>
                          <span className="badge" style={{ fontSize: 9, padding: "1px 4px", background: "rgba(16, 185, 129, 0.2)", color: "var(--accent-primary)" }}>Red</span>
                        </div>
                        {isSel && <CheckCircle2 size={14} color="var(--accent-primary)" />}
                      </div>
                      <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                        ₹{rdRates.rate_30m}/{rdRates.slot1_mins || 30}m · ₹{rdRates.rate_60m}/{rdRates.slot2_mins || 60}m
                      </div>
                    </button>
                  );
                })()}

                {/* 3. Shuffle (Safal) Option */}
                {(() => {
                  const shuffleRates = isRoyal ? royalShuffleRates : snookerShuffleRates;
                  const isSel = gameType === "Shuffle";
                  return (
                    <button
                      type="button"
                      onClick={() => setGameType("Shuffle")}
                      style={{
                        all: "unset",
                        padding: "10px 10px",
                        borderRadius: "var(--r-xs)",
                        background: isSel ? "rgba(59, 130, 246, 0.14)" : "var(--bg-surface)",
                        border: isSel ? "2px solid #60A5FA" : "1px solid var(--border-subtle)",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "space-between",
                        gap: 4,
                        transition: "all 0.15s ease",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <span style={{ fontSize: 12.5, fontWeight: 800, color: "var(--text-primary)" }}>Shuffle</span>
                          <span className="badge" style={{ fontSize: 9, padding: "1px 4px", background: "rgba(59, 130, 246, 0.2)", color: "#60A5FA" }}>Safal</span>
                        </div>
                        {isSel && <CheckCircle2 size={14} color="#60A5FA" />}
                      </div>
                      <div style={{ fontSize: 10.5, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                        ₹{shuffleRates.rate_30m}/{shuffleRates.slot1_mins || 30}m · ₹{shuffleRates.rate_60m}/{shuffleRates.slot2_mins || 60}m
                      </div>
                    </button>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Step B: Select Duration (Large Visual Selectors) */}
          <div>
            <label style={{ display: "block", fontSize: 11.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
              Select Initial Match Duration
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              {/* Slot 1 Option */}
              <button
                type="button"
                onClick={() => setDurationChoice("30m")}
                style={{
                  all: "unset",
                  padding: "14px 16px",
                  borderRadius: "var(--r-sm)",
                  background: durationChoice === "30m" ? "rgba(0, 199, 138, 0.12)" : "var(--bg-surface-inset)",
                  border: durationChoice === "30m" ? "2px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  transition: "all 0.15s ease",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                    {slot1Mins} Minutes
                  </span>
                  {durationChoice === "30m" && <CheckCircle2 size={16} color="var(--accent-primary)" />}
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: "var(--accent-primary)", fontFamily: "var(--font-mono)" }}>
                  ₹{pricing.rate_30m + extraPlayerFee}
                </div>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 2 }}>
                  {extraPlayerFee > 0 ? `Base ₹${pricing.rate_30m} + ₹${extraPlayerFee} (${extraPlayers} extra)` : "Standard match tariff"}
                </div>
              </button>

              {/* Slot 2 Option */}
              <button
                type="button"
                onClick={() => setDurationChoice("1h")}
                style={{
                  all: "unset",
                  padding: "14px 16px",
                  borderRadius: "var(--r-sm)",
                  background: durationChoice === "1h" ? "rgba(0, 199, 138, 0.12)" : "var(--bg-surface-inset)",
                  border: durationChoice === "1h" ? "2px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  transition: "all 0.15s ease",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                    {slot2Mins >= 60 ? `${Math.floor(slot2Mins / 60)} Hour${Math.floor(slot2Mins / 60) > 1 ? "s" : ""}${slot2Mins % 60 ? ` ${slot2Mins % 60}m` : ""}` : `${slot2Mins} Minutes`} ({slot2Mins}m)
                  </span>
                  {durationChoice === "1h" && <CheckCircle2 size={16} color="var(--accent-primary)" />}
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: "var(--accent-primary)", fontFamily: "var(--font-mono)" }}>
                  ₹{pricing.rate_60m + extraPlayerFee}
                </div>
                <div style={{ fontSize: 10.5, color: "var(--text-muted)", marginTop: 2 }}>
                  {extraPlayerFee > 0 ? `Base ₹${pricing.rate_60m} + ₹${extraPlayerFee} (${extraPlayers} extra)` : "Full frame tariff"}
                </div>
              </button>
            </div>
          </div>

          {/* Booking Summary Box */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: "var(--r-xs)",
              background: "var(--bg-surface-inset)",
              border: "1px solid var(--border-subtle)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: 12.5,
            }}
          >
            <div>
              <div style={{ color: "var(--text-muted)", fontSize: 11 }}>
                {hasGameCategories ? `${table.kind} (${gameType}) Tariff:` : "Total Match Rate:"}
              </div>
              <div style={{ fontSize: 16, fontWeight: 800, color: "var(--accent-primary)", fontFamily: "var(--font-mono)" }}>
                ₹{currentPrice}{" "}
                <span style={{ fontSize: 11, fontWeight: 500, color: "var(--text-secondary)" }}>
                  ({durationChoice === "30m" ? `${slot1Mins}m` : `${slot2Mins}m`} · {playerCount}P
                  {extraPlayerFee > 0 ? ` incl. +₹${extraPlayerFee}` : ""})
                </span>
              </div>
            </div>
            <div style={{ textAlign: "right", fontSize: 11, color: "var(--text-muted)" }}>
              <span>Manager: {user?.username || "manager"}</span>
              <div>Rate locked into session ledger</div>
            </div>
          </div>

          {/* Action Buttons */}
          <div style={{ display: "flex", gap: 10, marginTop: 4 }}>
            <button
              type="button"
              onClick={onClose}
              className="btn"
              style={{ flex: 1, height: 40 }}
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={isSubmitting}
              className="btn btn-primary"
              style={{
                flex: 1.5,
                height: 40,
                fontSize: 13,
                fontWeight: 700,
                gap: 6,
                background: "linear-gradient(180deg, #00C78A 0%, #009E6D 100%)",
              }}
            >
              <Play size={14} fill="currentColor" />
              <span>{isSubmitting ? "Locking Table..." : "Confirm & Start Match"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
