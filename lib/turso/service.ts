import { getTursoClient } from "./client";
import {
  CLUB_TIMEZONE,
  parseDbTimestamp,
  toClubDateStr,
  getClubTodayStr,
  getClubYesterdayStr,
  enumerateDateRange,
} from "@/lib/timezone";
import type {
  ClubTable,
  ClubSettings,
  Product,
  SessionRow,
  Expense,
  TablePricing,
  BusinessKPIs,
  CategoryTableUsage,
  TableKind,
  SessionItem,
  UdharDebtor,
  PaymentTransaction,
  DailyFinancialSummary,
  FinancialReportResult,
} from "@/lib/types";

const DEFAULT_CLUB_TABLES: ClubTable[] = [
  { id: "t-royal-1", number: 1, name: "Royal Table 1", kind: "Royal", status: "available", hourly_rate: 500, min_fee: 100 },
  { id: "t-royal-2", number: 2, name: "Royal Table 2", kind: "Royal", status: "available", hourly_rate: 500, min_fee: 100 },
  { id: "t-snooker-1", number: 3, name: "Snooker Table 1", kind: "Snooker", status: "available", hourly_rate: 350, min_fee: 70 },
  { id: "t-snooker-2", number: 4, name: "Snooker Table 2", kind: "Snooker", status: "available", hourly_rate: 350, min_fee: 70 },
  { id: "t-pool-1", number: 5, name: "Pool Table 1", kind: "Pool", status: "available", hourly_rate: 250, min_fee: 50 },
];


/** Formats remaining seconds into MM:SS or HH:MM */
export function formatCountdown(seconds: number): string {
  if (seconds <= 0) return "00:00";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return `${h}h ${remM.toString().padStart(2, "0")}m`;
  }
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/** Formats elapsed seconds into HH:MM:SS */
export function formatDurationFromStart(startIso?: string | null): string {
  if (!startIso) return "00:00:00";
  const start = new Date(startIso).getTime();
  if (isNaN(start)) return "00:00:00";
  const diffSec = Math.max(0, Math.floor((Date.now() - start) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

/** Calculates accrued table bill based on elapsed time and hourly rate */
export function calculateAccruedBill(
  startIso?: string | null,
  hourlyRate: number = 350,
  minFee: number = 50
): number {
  if (!startIso) return 0;
  const start = new Date(startIso).getTime();
  if (isNaN(start)) return 0;
  const hours = Math.max(0, (Date.now() - start) / (1000 * 60 * 60));
  const accrued = Math.round(hours * hourlyRate);
  return Math.max(minFee, accrued);
}

/** Gets today's and yesterday's date string YYYY-MM-DD in configured club timezone (Asia/Kolkata) */
function getLocalDateStrings() {
  return { today: getClubTodayStr(), yesterday: getClubYesterdayStr() };
}

/** 1. Fetch real club tables from Turso with live timer & session merge */
export async function getLiveTables(): Promise<ClubTable[]> {
  try {
    const client = getTursoClient();
    const result = await client.execute("SELECT * FROM club_tables ORDER BY number ASC");

    if (!result.rows || result.rows.length === 0) {
      return DEFAULT_CLUB_TABLES;
    }

    // Query active sessions to link live match data
    const activeSessionsRes = await client.execute("SELECT * FROM sessions WHERE status = 'active'");
    const activeMap = new Map<string, any>();
    for (const s of activeSessionsRes.rows as any[]) {
      if (s.table_id) activeMap.set(String(s.table_id), s);
    }

    return result.rows.map((row: any) => {
      const isPlaying = row.status === "playing";
      const activeSess = activeMap.get(String(row.id));

      const startIso = row.session_started_at || (activeSess ? activeSess.started_at : null);
      const scheduledEndIso = row.scheduled_end_at || (activeSess ? activeSess.scheduled_end_at : null);

      let remainingSec = 0;
      let isTimeUp = false;

      if (isPlaying && scheduledEndIso) {
        remainingSec = Math.floor((new Date(scheduledEndIso).getTime() - Date.now()) / 1000);
        isTimeUp = remainingSec <= 0;
      }

      let bill = 0;
      let tableAmount = 0;
      if (isPlaying) {
        if (activeSess) {
          tableAmount = Number(activeSess.table_amount || activeSess.rate_snapshot || 0);
          bill = Number(activeSess.final_total || activeSess.table_amount || 0);
        } else if (startIso) {
          tableAmount = Number(row.hourly_rate);
          bill = Number(row.hourly_rate);
        }
      }

      return {
        id: String(row.id),
        number: Number(row.number),
        name: String(row.name),
        kind: row.kind as ClubTable["kind"],
        status: row.status as ClubTable["status"],
        hourly_rate: Number(row.hourly_rate),
        min_fee: Number(row.min_fee || 50),
        player: row.current_player ? String(row.current_player) : (activeSess ? String(activeSess.customer_name) : undefined),
        phone: (() => {
          const p = row.current_phone || (activeSess ? activeSess.customer_phone : null);
          if (!p || String(p) === "null" || String(p).trim() === "") return undefined;
          return String(p).trim();
        })(),
        player_count: row.player_count ? Number(row.player_count) : (activeSess?.player_count ? Number(activeSess.player_count) : 2),
        game_type: row.game_type ? String(row.game_type) : (activeSess?.game_type ? String(activeSess.game_type) : undefined),
        session_started_at: startIso ? String(startIso) : undefined,
        scheduled_end_at: scheduledEndIso ? String(scheduledEndIso) : undefined,
        duration_choice: (row.duration_choice || (activeSess ? activeSess.duration_choice : "30m")) as "30m" | "1h",
        current_session_id: row.current_session_id ? String(row.current_session_id) : (activeSess ? String(activeSess.id) : undefined),
        elapsed: isPlaying && startIso ? formatDurationFromStart(String(startIso)) : undefined,
        bill,
        table_amount: tableAmount,
        cash_paid: activeSess ? Number(activeSess.cash_paid || 0) : 0,
        upi_paid: activeSess ? Number(activeSess.upi_paid || 0) : 0,
        udhar_amount: activeSess ? Number(activeSess.udhar_amount || 0) : 0,
        notes: row.notes ? String(row.notes) : undefined,
        remaining_seconds: remainingSec,
        is_time_up: isTimeUp,
      };
    });
  } catch (err) {
    console.debug("Error fetching tables from Turso, falling back to clean fleet:", err);
    return DEFAULT_CLUB_TABLES;
  }
}

/** 2. Fetch real products / menu from Turso */
export async function getLiveProducts(): Promise<Product[]> {
  try {
    const client = getTursoClient();
    const result = await client.execute("SELECT * FROM products ORDER BY name ASC");

    if (!result.rows || result.rows.length === 0) {
      return [];
    }

    return result.rows.map((p: any) => ({
      id: String(p.id),
      name: String(p.name),
      category: p.category as Product["category"],
      price: Number(p.price),
      cost_price: Number(p.cost_price || Math.round(Number(p.price) * 0.6)),
      active: Boolean(p.active),
      stock_count: Number(p.stock_count ?? 100),
    }));
  } catch (err) {
    console.debug("Error fetching products from Turso:", err);
    return [];
  }
}

/** 3. Fetch real sessions ledger from Turso */
export async function getLiveSessions(limit: number = 50): Promise<SessionRow[]> {
  try {
    const client = getTursoClient();
    const result = await client.execute({
      sql: "SELECT * FROM sessions WHERE status != 'voided' ORDER BY started_at DESC LIMIT ?",
      args: [limit],
    });

    if (!result.rows || result.rows.length === 0) {
      return [];
    }

    return result.rows.map((s: any) => {
      const start = new Date(String(s.started_at));
      const end = s.ended_at ? new Date(String(s.ended_at)) : new Date();
      const diffMins = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60000));
      const hours = Math.floor(diffMins / 60);
      const mins = diffMins % 60;
      const durationStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;

      return {
        id: String(s.id),
        table_id: String(s.table_id || "table"),
        table: String(s.table_name || "Arena Table"),
        table_kind: (s.table_kind as any) || "Snooker",
        game_type: s.game_type ? String(s.game_type) : undefined,
        player: String(s.customer_name || "Walk-in Player"),
        phone: s.customer_phone && String(s.customer_phone) !== "null" ? String(s.customer_phone) : undefined,
        player_count: s.player_count != null ? Number(s.player_count) : undefined,
        loser_name: s.loser_name ? String(s.loser_name) : undefined,
        extra_player_fee: s.extra_player_fee != null ? Number(s.extra_player_fee) : 0,
        hourly_rate: Number(s.hourly_rate),
        rate_snapshot: Number(s.rate_snapshot || s.hourly_rate),
        started_at: String(s.started_at),
        ended_at: s.ended_at ? String(s.ended_at) : undefined,
        duration: durationStr,
        duration_minutes: diffMins,
        table_amount: Number(s.table_amount || 0),
        items_amount: Number(s.items_amount || 0),
        discount_amount: Number(s.discount_amount || 0),
        discount_reason: s.discount_reason ? String(s.discount_reason) : undefined,
        amount: Number(s.final_total || 0),
        paid: Boolean(s.paid),
        payment_status: (s.payment_status as SessionRow["payment_status"]) || (s.paid ? "Paid" : "Unpaid"),
        payment_method: s.payment_method || "cash",
        created_by: String(s.created_by || "manager"),
        status: (s.status as SessionRow["status"]) || "active",
        cash_paid: s.cash_paid != null ? Number(s.cash_paid) : undefined,
        upi_paid: s.upi_paid != null ? Number(s.upi_paid) : undefined,
        udhar_amount: s.udhar_amount != null ? Number(s.udhar_amount) : undefined,
        upi_reference: s.upi_reference ? String(s.upi_reference) : undefined,
      };
    });
  } catch (err) {
    console.debug("Error fetching sessions from Turso:", err);
    return [];
  }
}

/** 4. Business Overview KPIs (reconciled with Financial Report in configured club timezone) */
export async function getBusinessKPIs(): Promise<BusinessKPIs> {
  const { today, yesterday } = getLocalDateStrings();
  try {
    const [report, client] = await Promise.all([
      getFinancialReport({ startDate: yesterday, endDate: today }),
      Promise.resolve(getTursoClient()),
    ]);

    // Query today's & yesterday's sessions in club timezone (+330 mins IST) for unique customer count & billed totals
    const sessionsRes = await client.execute({
      sql: `SELECT customer_name, customer_phone, started_at, final_total, status
            FROM sessions
            WHERE status != 'voided'
              AND date(started_at, '+330 minutes') >= ?
              AND date(started_at, '+330 minutes') <= ?`,
      args: [yesterday, today],
    });

    const todayCustomersSet = new Set<string>();
    const yesterdayCustomersSet = new Set<string>();
    let totalRevenueBilled = 0;

    for (const row of sessionsRes.rows as any[]) {
      const dateStr = toClubDateStr(String(row.started_at));
      const custIdentifier = (row.customer_phone || row.customer_name || "").toLowerCase().trim();
      const amount = Number(row.final_total || 0);

      if (dateStr === today) {
        if (custIdentifier) todayCustomersSet.add(custIdentifier);
        totalRevenueBilled += amount;
      } else if (dateStr === yesterday) {
        if (custIdentifier) yesterdayCustomersSet.add(custIdentifier);
      }
    }

    const todayRow = report.dailyBreakdown.find((d) => d.date === today);
    const yesterdayRow = report.dailyBreakdown.find((d) => d.date === yesterday);

    const todayCollection = todayRow?.revenue ?? 0;
    const yesterdayCollection = yesterdayRow?.revenue ?? 0;
    const cashCollection = todayRow?.cashRevenue ?? 0;
    const digitalCollection = todayRow?.digitalRevenue ?? 0;
    const todayExpenses = todayRow?.expenses ?? 0;
    const yesterdayExpenses = yesterdayRow?.expenses ?? 0;

    return {
      todayCustomers: todayCustomersSet.size,
      yesterdayCustomers: yesterdayCustomersSet.size,
      todayCollection,
      yesterdayCollection,
      cashCollection,
      digitalCollection,
      todayExpenses,
      yesterdayExpenses,
      netCollection: todayCollection - todayExpenses,
      yesterdayNetCollection: yesterdayCollection - yesterdayExpenses,
      totalRevenueBilled,
    };
  } catch (err) {
    console.debug("Error computing KPIs from Turso:", err);
    return {
      todayCustomers: 0,
      yesterdayCustomers: 0,
      todayCollection: 0,
      yesterdayCollection: 0,
      cashCollection: 0,
      digitalCollection: 0,
      todayExpenses: 0,
      yesterdayExpenses: 0,
      netCollection: 0,
      yesterdayNetCollection: 0,
      totalRevenueBilled: 0,
    };
  }
}

/** 5. Today's Table Activity by Category (Royal, Snooker, Pool) in configured club timezone */
export async function getCategoryTableUsageToday(): Promise<Record<TableKind, CategoryTableUsage>> {
  const { today } = getLocalDateStrings();
  const baseMap: Record<TableKind, CategoryTableUsage> = {
    Royal: {
      kind: "Royal",
      sessionsToday: 0,
      uniqueCustomers: 0,
      totalBilled: 0,
      amountCollected: 0,
      totalOccupiedMinutes: 0,
      tablesOccupied: 0,
      totalTables: 2,
    },
    Snooker: {
      kind: "Snooker",
      sessionsToday: 0,
      uniqueCustomers: 0,
      totalBilled: 0,
      amountCollected: 0,
      totalOccupiedMinutes: 0,
      tablesOccupied: 0,
      totalTables: 2,
    },
    Pool: {
      kind: "Pool",
      sessionsToday: 0,
      uniqueCustomers: 0,
      totalBilled: 0,
      amountCollected: 0,
      totalOccupiedMinutes: 0,
      tablesOccupied: 0,
      totalTables: 1,
    },
  };

  try {
    const client = getTursoClient();

    // Query current club_tables status
    const tablesRes = await client.execute("SELECT kind, status FROM club_tables");
    for (const t of tablesRes.rows as any[]) {
      const kind = t.kind as TableKind;
      if (baseMap[kind] && t.status === "playing") {
        baseMap[kind].tablesOccupied += 1;
      }
    }

    // Query today's sessions (started in Asia/Kolkata calendar day) and today's actual payment receipts
    const [sessionsRes, txRes, legacyPaidRes] = await Promise.all([
      client.execute({
        sql: `SELECT table_kind, customer_name, customer_phone, final_total, duration_minutes 
              FROM sessions 
              WHERE date(started_at, '+330 minutes') = ? AND status != 'voided'`,
        args: [today],
      }),
      client.execute({
        sql: `SELECT pt.amount, pt.recorded_at, pt.transaction_type, s.table_kind
              FROM payment_transactions pt
              LEFT JOIN sessions s ON pt.session_id = s.id
              WHERE date(pt.recorded_at, '+330 minutes') = ?
                AND pt.transaction_type != 'void'
                AND (
                  s.id IS NULL
                  OR s.status != 'voided'
                  OR EXISTS (
                    SELECT 1 FROM payment_transactions pt2
                    WHERE pt2.session_id = pt.session_id AND pt2.transaction_type = 'refund'
                  )
                )`,
        args: [today],
      }),
      client.execute({
        sql: `SELECT table_kind, cash_paid, upi_paid, ended_at, started_at
              FROM sessions s
              WHERE s.status != 'voided'
                AND NOT EXISTS (SELECT 1 FROM payment_transactions pt WHERE pt.session_id = s.id)
                AND (COALESCE(s.cash_paid, 0) + COALESCE(s.upi_paid, 0)) > 0
                AND date(COALESCE(s.ended_at, s.started_at), '+330 minutes') = ?`,
        args: [today],
      }),
    ]);

    const custSets: Record<TableKind, Set<string>> = {
      Royal: new Set(),
      Snooker: new Set(),
      Pool: new Set(),
    };

    for (const s of sessionsRes.rows as any[]) {
      const kind = (s.table_kind as TableKind) || "Snooker";
      if (!baseMap[kind]) continue;

      baseMap[kind].sessionsToday += 1;
      const cust = (s.customer_phone || s.customer_name || "").toLowerCase().trim();
      if (cust) custSets[kind].add(cust);

      baseMap[kind].totalBilled += Number(s.final_total || 0);
      baseMap[kind].totalOccupiedMinutes += Number(s.duration_minutes || 0);
    }

    for (const r of txRes.rows as any[]) {
      if (toClubDateStr(String(r.recorded_at)) !== today) continue;
      const kind = (r.table_kind as TableKind) || "Snooker";
      if (!baseMap[kind]) continue;
      baseMap[kind].amountCollected += Number(r.amount || 0);
    }

    for (const r of legacyPaidRes.rows as any[]) {
      if (toClubDateStr(String(r.ended_at || r.started_at)) !== today) continue;
      const kind = (r.table_kind as TableKind) || "Snooker";
      if (!baseMap[kind]) continue;
      baseMap[kind].amountCollected += Number(r.cash_paid || 0) + Number(r.upi_paid || 0);
    }

    baseMap.Royal.uniqueCustomers = custSets.Royal.size;
    baseMap.Snooker.uniqueCustomers = custSets.Snooker.size;
    baseMap.Pool.uniqueCustomers = custSets.Pool.size;

    return baseMap;
  } catch (err) {
    console.debug("Error computing table usage by category:", err);
    return baseMap;
  }
}

/** 6. Table Pricing Management (Owner Configurable) */
export async function getTablePricing(): Promise<TablePricing[]> {
  try {
    const client = getTursoClient();
    const res = await client.execute("SELECT * FROM table_pricing ORDER BY category ASC");
    if (!res.rows || res.rows.length === 0) {
      return [
        { id: "price_royal", category: "Royal", rate_30m: 300, rate_60m: 500 },
        { id: "price_royal_rd", category: "Royal_RD", rate_30m: 300, rate_60m: 500 },
        { id: "price_royal_shuffle", category: "Royal_Shuffle", rate_30m: 350, rate_60m: 600 },
        { id: "price_snooker", category: "Snooker", rate_30m: 200, rate_60m: 350 },
        { id: "price_snooker_rd", category: "Snooker_RD", rate_30m: 200, rate_60m: 350 },
        { id: "price_snooker_shuffle", category: "Snooker_Shuffle", rate_30m: 250, rate_60m: 400 },
        { id: "price_pool", category: "Pool", rate_30m: 150, rate_60m: 250 },
      ];
    }
    const pricingList = res.rows.map((r: any) => ({
      id: String(r.id),
      category: String(r.category) as any,
      rate_30m: Number(r.rate_30m),
      rate_60m: Number(r.rate_60m),
      slot1_mins: Number(r.slot1_mins || 30),
      slot2_mins: Number(r.slot2_mins || 60),
      updated_by: r.updated_by ? String(r.updated_by) : "owner",
      updated_at: r.updated_at ? String(r.updated_at) : undefined,
    }));

    // Ensure Royal 3 categories exist
    const royalLegacy = pricingList.find((p) => p.category === "Royal");
    if (!pricingList.some((p) => p.category === "Royal")) {
      pricingList.push({
        id: "price_royal",
        category: "Royal",
        rate_30m: 300,
        rate_60m: 500,
        slot1_mins: 30,
        slot2_mins: 60,
        updated_by: "owner",
        updated_at: undefined,
      });
    }
    if (!pricingList.some((p) => p.category === "Royal_RD")) {
      pricingList.push({
        id: "price_royal_rd",
        category: "Royal_RD",
        rate_30m: royalLegacy ? royalLegacy.rate_30m : 300,
        rate_60m: royalLegacy ? royalLegacy.rate_60m : 500,
        slot1_mins: royalLegacy?.slot1_mins || 30,
        slot2_mins: royalLegacy?.slot2_mins || 60,
        updated_by: "owner",
        updated_at: undefined,
      });
    }
    if (!pricingList.some((p) => p.category === "Royal_Shuffle")) {
      pricingList.push({
        id: "price_royal_shuffle",
        category: "Royal_Shuffle",
        rate_30m: royalLegacy ? Math.round(royalLegacy.rate_30m * 1.15) : 350,
        rate_60m: royalLegacy ? Math.round(royalLegacy.rate_60m * 1.2) : 600,
        slot1_mins: royalLegacy?.slot1_mins || 30,
        slot2_mins: royalLegacy?.slot2_mins || 60,
        updated_by: "owner",
        updated_at: undefined,
      });
    }

    // Ensure Snooker 3 categories exist
    const snookerLegacy = pricingList.find((p) => p.category === "Snooker");
    if (!pricingList.some((p) => p.category === "Snooker")) {
      pricingList.push({
        id: "price_snooker",
        category: "Snooker",
        rate_30m: 200,
        rate_60m: 350,
        slot1_mins: 30,
        slot2_mins: 60,
        updated_by: "owner",
        updated_at: undefined,
      });
    }
    if (!pricingList.some((p) => p.category === "Snooker_RD")) {
      pricingList.push({
        id: "price_snooker_rd",
        category: "Snooker_RD",
        rate_30m: snookerLegacy ? snookerLegacy.rate_30m : 200,
        rate_60m: snookerLegacy ? snookerLegacy.rate_60m : 350,
        slot1_mins: snookerLegacy?.slot1_mins || 30,
        slot2_mins: snookerLegacy?.slot2_mins || 60,
        updated_by: "owner",
        updated_at: undefined,
      });
    }
    if (!pricingList.some((p) => p.category === "Snooker_Shuffle")) {
      pricingList.push({
        id: "price_snooker_shuffle",
        category: "Snooker_Shuffle",
        rate_30m: snookerLegacy ? Math.round(snookerLegacy.rate_30m * 1.25) : 250,
        rate_60m: snookerLegacy ? Math.round(snookerLegacy.rate_60m * 1.15) : 400,
        slot1_mins: snookerLegacy?.slot1_mins || 30,
        slot2_mins: snookerLegacy?.slot2_mins || 60,
        updated_by: "owner",
        updated_at: undefined,
      });
    }

    // Ensure Pool exists
    if (!pricingList.some((p) => p.category === "Pool")) {
      pricingList.push({
        id: "price_pool",
        category: "Pool",
        rate_30m: 150,
        rate_60m: 250,
        slot1_mins: 30,
        slot2_mins: 60,
        updated_by: "owner",
        updated_at: undefined,
      });
    }

    return pricingList;
  } catch (err) {
    console.debug("Error loading table pricing:", err);
    return [];
  }
}

export async function updateTablePricing(
  category: string,
  rate_30m: number,
  rate_60m: number,
  slot1_mins: number = 30,
  slot2_mins: number = 60,
  updatedBy: string = "manager",
  userRole: string = "staff"
) {
  // Validate authorized roles (manager or owner)
  if (userRole !== "owner" && userRole !== "staff") {
    return false;
  }

  try {
    const client = getTursoClient();
    await client.execute({
      sql: `INSERT INTO table_pricing (id, category, rate_30m, rate_60m, slot1_mins, slot2_mins, updated_by, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT (category) DO UPDATE SET
              rate_30m = excluded.rate_30m,
              rate_60m = excluded.rate_60m,
              slot1_mins = excluded.slot1_mins,
              slot2_mins = excluded.slot2_mins,
              updated_by = excluded.updated_by,
              updated_at = datetime('now')`,
      args: [`price_${category.toLowerCase()}`, category, rate_30m, rate_60m, slot1_mins, slot2_mins, updatedBy],
    });

    // Also update current active tables default hourly rate
    if (category === "Royal") {
      await client.execute({
        sql: `UPDATE club_tables SET hourly_rate = ?, updated_at = datetime('now') WHERE kind = 'Royal'`,
        args: [rate_60m],
      });
    } else if (category === "Snooker") {
      await client.execute({
        sql: `UPDATE club_tables SET hourly_rate = ?, updated_at = datetime('now') WHERE kind = 'Snooker'`,
        args: [rate_60m],
      });
    } else if (category === "Pool") {
      await client.execute({
        sql: `UPDATE club_tables SET hourly_rate = ?, updated_at = datetime('now') WHERE kind = 'Pool'`,
        args: [rate_60m],
      });
    }

    // Log to audit trail
    await client.execute({
      sql: `INSERT INTO audit_logs (id, action, role, details) VALUES (?, ?, ?, ?)`,
      args: [
        `audit_${Date.now()}`,
        "UPDATE_PRICING",
        userRole,
        JSON.stringify({ category, rate_30m, rate_60m, updatedBy, userRole }),
      ],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "update_pricing" });
        bc.close();
      } catch (e) {}
    }
    return true;
  } catch (err) {
    console.error("Failed to update table pricing:", err);
    return false;
  }
}

/** 6b. Batch Save Table Pricing for All Categories (Atomic, Validated, Preserves Historical Sessions) */
export async function saveAllTablePricing(
  rates: { category: string; rate_30m: number; rate_60m: number; slot1_mins?: number; slot2_mins?: number }[],
  updatedBy: string = "manager",
  userRole: string = "staff"
): Promise<{ success: boolean; error?: string }> {
  // Validate authorized roles
  if (userRole !== "owner" && userRole !== "staff") {
    return { success: false, error: "Unauthorized: Only managers and owners are permitted to update table rates." };
  }

  // Deduplicate by category (reject accidental duplicate keys)
  const seenCategories = new Set<string>();
  const normalizedRates: {
    category: string;
    rate_30m: number;
    rate_60m: number;
    slot1_mins: number;
    slot2_mins: number;
  }[] = [];

  for (const r of rates) {
    const cat = String(r.category || "").trim();
    if (!cat) {
      return { success: false, error: "Category name cannot be empty." };
    }
    if (seenCategories.has(cat)) {
      return { success: false, error: `Duplicate pricing category detected: ${cat}.` };
    }
    seenCategories.add(cat);

    const r30 = Number(r.rate_30m);
    const r60 = Number(r.rate_60m);
    const s1 = Number(r.slot1_mins ?? 30);
    const s2 = Number(r.slot2_mins ?? 60);

    if (!Number.isFinite(r30) || r30 < 0 || !Number.isFinite(r60) || r60 < 0) {
      return {
        success: false,
        error: `Invalid tariff entered for ${cat}. All prices must be non-negative numeric amounts.`,
      };
    }
    if (!Number.isFinite(s1) || s1 < 1 || s1 > 720 || !Number.isFinite(s2) || s2 < 1 || s2 > 720) {
      return {
        success: false,
        error: `Invalid slot duration for ${cat}. Durations must be between 1 and 720 minutes.`,
      };
    }
    if (s1 >= s2) {
      return {
        success: false,
        error: `Invalid time slots for ${cat}: Slot 1 (${s1}m) must be shorter than Slot 2 (${s2}m) to prevent overlapping or duplicate slots.`,
      };
    }

    normalizedRates.push({
      category: cat,
      rate_30m: r30,
      rate_60m: r60,
      slot1_mins: Math.round(s1),
      slot2_mins: Math.round(s2),
    });
  }

  try {
    const client = getTursoClient();
    const statements: { sql: string; args: any[] }[] = [];

    for (const r of normalizedRates) {
      statements.push({
        sql: `INSERT INTO table_pricing (id, category, rate_30m, rate_60m, slot1_mins, slot2_mins, updated_by, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
              ON CONFLICT (category) DO UPDATE SET
                rate_30m = excluded.rate_30m,
                rate_60m = excluded.rate_60m,
                slot1_mins = excluded.slot1_mins,
                slot2_mins = excluded.slot2_mins,
                updated_by = excluded.updated_by,
                updated_at = datetime('now')`,
        args: [
          `price_${r.category.toLowerCase()}`,
          r.category,
          r.rate_30m,
          r.rate_60m,
          r.slot1_mins,
          r.slot2_mins,
          updatedBy,
        ],
      });

      // Update club_tables fleet baseline hourly rate for that category (does NOT mutate existing sessions)
      if (r.category === "Royal" || r.category === "Snooker" || r.category === "Pool") {
        statements.push({
          sql: `UPDATE club_tables SET hourly_rate = ?, updated_at = datetime('now') WHERE kind = ?`,
          args: [r.rate_60m, r.category],
        });
      }
    }

    // Record audit trail atomically with pricing updates
    statements.push({
      sql: `INSERT INTO audit_logs (id, action, role, details) VALUES (?, ?, ?, ?)`,
      args: [
        `audit_${Date.now()}`,
        "UPDATE_ALL_PRICING",
        userRole,
        JSON.stringify({ rates: normalizedRates, updatedBy, userRole, timestamp: new Date().toISOString() }),
      ],
    });

    await client.batch(statements, "write");

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "update_pricing" });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to save all table pricing:", err);
    return { success: false, error: String(err) };
  }
}

/** 6c. Club Operating Timings (Opening / Closing Hours with Overnight Support) */
export async function getClubSettings(): Promise<ClubSettings> {
  const fallback: ClubSettings = {
    id: "default",
    opening_time: "10:00",
    closing_time: "02:00",
    allow_overnight: true,
    timezone: CLUB_TIMEZONE,
  };
  try {
    const client = getTursoClient();
    const res = await client.execute("SELECT * FROM club_settings WHERE id = 'default' LIMIT 1");
    if (!res.rows || res.rows.length === 0) return fallback;
    const r: any = res.rows[0];
    return {
      id: String(r.id || "default"),
      opening_time: String(r.opening_time || "10:00"),
      closing_time: String(r.closing_time || "02:00"),
      allow_overnight: Boolean(r.allow_overnight ?? 1),
      timezone: String(r.timezone || CLUB_TIMEZONE),
      updated_by: r.updated_by ? String(r.updated_by) : undefined,
      updated_at: r.updated_at ? String(r.updated_at) : undefined,
    };
  } catch (err) {
    console.debug("Error loading club settings:", err);
    return fallback;
  }
}

export async function saveClubSettings(params: {
  opening_time: string;
  closing_time: string;
  allow_overnight: boolean;
  updatedBy?: string;
  userRole?: string;
}): Promise<{ success: boolean; error?: string }> {
  const role = params.userRole || "staff";
  if (role !== "owner" && role !== "staff") {
    return { success: false, error: "Unauthorized: Only authorized users can update club timings." };
  }

  const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
  if (!timeRegex.test(params.opening_time) || !timeRegex.test(params.closing_time)) {
    return { success: false, error: "Invalid time format. Please use HH:MM (24-hour format)." };
  }
  if (params.opening_time === params.closing_time) {
    return { success: false, error: "Opening time and closing time cannot be identical." };
  }
  if (!params.allow_overnight && params.closing_time <= params.opening_time) {
    return {
      success: false,
      error: "Closing time must be after opening time unless overnight operating hours are enabled.",
    };
  }

  try {
    const client = getTursoClient();
    await client.batch(
      [
        {
          sql: `INSERT INTO club_settings (id, opening_time, closing_time, allow_overnight, timezone, updated_by, updated_at)
                VALUES ('default', ?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT (id) DO UPDATE SET
                  opening_time = excluded.opening_time,
                  closing_time = excluded.closing_time,
                  allow_overnight = excluded.allow_overnight,
                  timezone = excluded.timezone,
                  updated_by = excluded.updated_by,
                  updated_at = datetime('now')`,
          args: [
            params.opening_time,
            params.closing_time,
            params.allow_overnight ? 1 : 0,
            CLUB_TIMEZONE,
            params.updatedBy || "owner",
          ],
        },
        {
          sql: `INSERT INTO audit_logs (id, action, role, details) VALUES (?, ?, ?, ?)`,
          args: [
            `audit_${Date.now()}`,
            "UPDATE_CLUB_TIMINGS",
            role,
            JSON.stringify({
              opening_time: params.opening_time,
              closing_time: params.closing_time,
              allow_overnight: params.allow_overnight,
              updatedBy: params.updatedBy || "owner",
              timestamp: new Date().toISOString(),
            }),
          ],
        },
      ],
      "write"
    );

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "update_club_settings" });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to save club settings:", err);
    return { success: false, error: String(err) };
  }
}

/** 7. Expense Management */
export async function getExpenses(filterCategory?: string, dateFrom?: string, dateTo?: string, limitCount: number = 1000): Promise<Expense[]> {
  try {
    const client = getTursoClient();
    let query = "SELECT * FROM expenses WHERE 1=1";
    const args: any[] = [];

    if (filterCategory && filterCategory !== "All") {
      query += " AND category = ?";
      args.push(filterCategory);
    }
    if (dateFrom) {
      query += " AND date(COALESCE(NULLIF(expense_date, ''), created_at), '+330 minutes') >= ?";
      args.push(dateFrom);
    }
    if (dateTo) {
      query += " AND date(COALESCE(NULLIF(expense_date, ''), created_at), '+330 minutes') <= ?";
      args.push(dateTo);
    }

    query += " ORDER BY expense_date DESC, created_at DESC LIMIT ?";
    args.push(limitCount);

    const res = await client.execute({ sql: query, args });
    return res.rows.map((r: any) => ({
      id: String(r.id),
      title: String(r.title),
      category: r.category as Expense["category"],
      amount: Number(r.amount),
      expense_date: toClubDateStr(String(r.expense_date || r.created_at || "")),
      payment_method: r.payment_method as Expense["payment_method"],
      paid_to: String(r.paid_to),
      notes: r.notes ? String(r.notes) : undefined,
      receipt_url: r.receipt_url ? String(r.receipt_url) : undefined,
      created_by: String(r.created_by || "owner"),
      created_at: String(r.created_at),
    }));
  } catch (err) {
    console.debug("Error fetching expenses:", err);
    return [];
  }
}

export async function insertExpense(expense: Omit<Expense, "id" | "created_at" | "updated_at">) {
  try {
    const client = getTursoClient();
    const id = `exp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    await client.execute({
      sql: `INSERT INTO expenses (id, title, category, amount, expense_date, payment_method, paid_to, notes, receipt_url, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        expense.title,
        expense.category,
        expense.amount,
        expense.expense_date,
        expense.payment_method,
        expense.paid_to,
        expense.notes || null,
        expense.receipt_url || null,
        expense.created_by,
      ],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return { success: true, id };
  } catch (err) {
    console.error("Failed to insert expense:", err);
    return { success: false, error: String(err) };
  }
}

export async function updateExpense(id: string, updates: Partial<Expense>) {
  try {
    const client = getTursoClient();
    const sets: string[] = ["updated_at = datetime('now')"];
    const args: any[] = [];

    if (updates.title !== undefined) {
      sets.push("title = ?");
      args.push(updates.title);
    }
    if (updates.category !== undefined) {
      sets.push("category = ?");
      args.push(updates.category);
    }
    if (updates.amount !== undefined) {
      sets.push("amount = ?");
      args.push(updates.amount);
    }
    if (updates.expense_date !== undefined) {
      sets.push("expense_date = ?");
      args.push(updates.expense_date);
    }
    if (updates.payment_method !== undefined) {
      sets.push("payment_method = ?");
      args.push(updates.payment_method);
    }
    if (updates.paid_to !== undefined) {
      sets.push("paid_to = ?");
      args.push(updates.paid_to);
    }
    if (updates.notes !== undefined) {
      sets.push("notes = ?");
      args.push(updates.notes);
    }

    args.push(id);
    await client.execute({
      sql: `UPDATE expenses SET ${sets.join(", ")} WHERE id = ?`,
      args,
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to update expense:", err);
    return false;
  }
}

export async function deleteExpense(id: string) {
  try {
    const client = getTursoClient();
    await client.execute({
      sql: "DELETE FROM expenses WHERE id = ?",
      args: [id],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to delete expense:", err);
    return false;
  }
}

/** 8. Manager & Staff Accountability */
export interface StaffStats {
  managerName: string;
  entriesToday: number;
  sessionsStarted: number;
  sessionsCompleted: number;
  collectionsRecorded: number;
  outstandingPayments: number;
}

export async function getStaffAccountability(): Promise<StaffStats[]> {
  const { today } = getLocalDateStrings();
  try {
    const client = getTursoClient();
    const [res, txRes, legacyPaidRes] = await Promise.all([
      client.execute({
        sql: `SELECT created_by, status, paid, final_total, cash_paid, upi_paid, udhar_amount
              FROM sessions
              WHERE date(started_at, '+330 minutes') = ? AND status != 'voided'`,
        args: [today],
      }),
      client.execute({
        sql: `SELECT pt.recorded_by, pt.amount, pt.recorded_at
              FROM payment_transactions pt
              LEFT JOIN sessions s ON pt.session_id = s.id
              WHERE date(pt.recorded_at, '+330 minutes') = ?
                AND pt.transaction_type != 'void'
                AND (
                  s.id IS NULL
                  OR s.status != 'voided'
                  OR EXISTS (
                    SELECT 1 FROM payment_transactions pt2
                    WHERE pt2.session_id = pt.session_id AND pt2.transaction_type = 'refund'
                  )
                )`,
        args: [today],
      }),
      client.execute({
        sql: `SELECT created_by, cash_paid, upi_paid, ended_at, started_at
              FROM sessions s
              WHERE s.status != 'voided'
                AND NOT EXISTS (SELECT 1 FROM payment_transactions pt WHERE pt.session_id = s.id)
                AND (COALESCE(s.cash_paid, 0) + COALESCE(s.upi_paid, 0)) > 0
                AND date(COALESCE(s.ended_at, s.started_at), '+330 minutes') = ?`,
        args: [today],
      }),
    ]);

    const map = new Map<string, StaffStats>();
    const ensureStaff = (name: string) => {
      if (!map.has(name)) {
        map.set(name, {
          managerName: name,
          entriesToday: 0,
          sessionsStarted: 0,
          sessionsCompleted: 0,
          collectionsRecorded: 0,
          outstandingPayments: 0,
        });
      }
      return map.get(name)!;
    };

    // Seed default manager
    ensureStaff("manager");

    for (const r of res.rows as any[]) {
      const item = ensureStaff(String(r.created_by || "manager"));
      item.entriesToday += 1;
      if (r.status === "active") item.sessionsStarted += 1;
      if (r.status === "completed") item.sessionsCompleted += 1;
      const amt = Number(r.final_total || 0);
      const collected = Number(r.cash_paid || 0) + Number(r.upi_paid || 0);
      const effectiveCollected = collected > 0 ? collected : (r.paid ? amt : 0);
      const udhar = r.udhar_amount != null ? Number(r.udhar_amount) : Math.max(0, amt - effectiveCollected);

      if (!r.paid && udhar > 0) {
        item.outstandingPayments += udhar;
      }
    }

    for (const r of txRes.rows as any[]) {
      if (toClubDateStr(String(r.recorded_at)) !== today) continue;
      const item = ensureStaff(String(r.recorded_by || "manager"));
      item.collectionsRecorded += Number(r.amount || 0);
    }

    for (const r of legacyPaidRes.rows as any[]) {
      if (toClubDateStr(String(r.ended_at || r.started_at)) !== today) continue;
      const item = ensureStaff(String(r.created_by || "manager"));
      item.collectionsRecorded += Number(r.cash_paid || 0) + Number(r.upi_paid || 0);
    }

    return Array.from(map.values());
  } catch (err) {
    console.debug("Error computing staff stats:", err);
    return [
      {
        managerName: "manager",
        entriesToday: 0,
        sessionsStarted: 0,
        sessionsCompleted: 0,
        collectionsRecorded: 0,
        outstandingPayments: 0,
      },
    ];
  }
}

/** 9. Update single table hourly rate in Turso */
export async function updateTableRate(id: string, rate: number) {
  try {
    const client = getTursoClient();
    await client.execute({
      sql: "UPDATE club_tables SET hourly_rate = ?, updated_at = datetime('now') WHERE id = ?",
      args: [rate, id],
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to update table rate in Turso:", err);
    return false;
  }
}

/** 10. Bulk update hourly rates by kind in Turso */
export async function updateBulkTableRates(kind: string, rate: number) {
  try {
    const client = getTursoClient();
    await client.execute({
      sql: "UPDATE club_tables SET hourly_rate = ?, updated_at = datetime('now') WHERE kind = ?",
      args: [rate, kind],
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to update bulk rates in Turso:", err);
    return false;
  }
}

/** 11. Insert new product into Turso */
export async function insertProduct(product: {
  id?: string;
  name: string;
  category: string;
  price: number;
  cost_price?: number;
  active?: boolean;
  stock_count?: number;
}) {
  try {
    const client = getTursoClient();
    const id = product.id || `prod_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    await client.execute({
      sql: `INSERT INTO products (id, name, category, price, cost_price, active, stock_count)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        id,
        product.name,
        product.category,
        product.price,
        product.cost_price ?? Math.round(product.price * 0.6),
        product.active ? 1 : 0,
        product.stock_count ?? 100,
      ],
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to insert product in Turso:", err);
    return false;
  }
}

/** 12. Update product in Turso */
export async function updateProduct(id: string, updates: Partial<Product>) {
  try {
    const client = getTursoClient();
    const sets: string[] = ["updated_at = datetime('now')"];
    const args: any[] = [];

    if (updates.name !== undefined) {
      sets.push("name = ?");
      args.push(updates.name);
    }
    if (updates.category !== undefined) {
      sets.push("category = ?");
      args.push(updates.category);
    }
    if (updates.price !== undefined) {
      sets.push("price = ?");
      args.push(updates.price);
    }
    if (updates.cost_price !== undefined) {
      sets.push("cost_price = ?");
      args.push(updates.cost_price);
    }
    if (updates.active !== undefined) {
      sets.push("active = ?");
      args.push(updates.active ? 1 : 0);
    }
    if (updates.stock_count !== undefined) {
      sets.push("stock_count = ?");
      args.push(updates.stock_count);
    }

    args.push(id);
    await client.execute({
      sql: `UPDATE products SET ${sets.join(", ")} WHERE id = ?`,
      args,
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to update product in Turso:", err);
    return false;
  }
}

/** 13. Delete product from Turso */
export async function deleteProduct(id: string) {
  try {
    const client = getTursoClient();
    await client.execute({
      sql: "DELETE FROM products WHERE id = ?",
      args: [id],
    });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to delete product in Turso:", err);
    return false;
  }
}

/** 14. Start Arena Session in Turso */
export async function startArenaSession(params: {
  tableId: string;
  tableName: string;
  tableKind?: TableKind;
  player: string;
  phone?: string;
  notes?: string;
  hourlyRate: number;
  startedAtIso: string;
  createdBy?: string;
}) {
  try {
    const client = getTursoClient();
    const sessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    // Update club table status
    await client.execute({
      sql: `UPDATE club_tables 
            SET status = 'playing', current_player = ?, current_phone = ?, session_started_at = ?, notes = ?, updated_at = datetime('now')
            WHERE id = ?`,
      args: [params.player, params.phone || null, params.startedAtIso, params.notes || null, params.tableId],
    });

    // Create session record
    await client.execute({
      sql: `INSERT INTO sessions (id, table_id, table_name, table_kind, customer_name, customer_phone, hourly_rate, rate_snapshot, started_at, status, paid, payment_status, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, 'Unpaid', ?)`,
      args: [
        sessionId,
        params.tableId,
        params.tableName,
        params.tableKind || "Snooker",
        params.player,
        params.phone || null,
        params.hourlyRate,
        params.hourlyRate,
        params.startedAtIso,
        params.createdBy || "manager",
      ],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to start arena session in Turso:", err);
    return false;
  }
}

/** 15. Settle / End Arena Session in Turso */
export async function settleArenaSession(params: {
  tableId: string;
  tableAmount: number;
  itemsAmount: number;
  discountAmount: number;
  discountReason?: string;
  finalTotal: number;
  paymentMethod: string;
  durationMins: number;
}) {
  try {
    const client = getTursoClient();

    // Reset table status to available
    await client.execute({
      sql: `UPDATE club_tables 
            SET status = 'available', current_player = NULL, current_phone = NULL, session_started_at = NULL, notes = NULL, updated_at = datetime('now')
            WHERE id = ?`,
      args: [params.tableId],
    });

    // Update latest active session for this table
    await client.execute({
      sql: `UPDATE sessions
            SET status = 'completed', ended_at = datetime('now'), duration_minutes = ?, table_amount = ?, items_amount = ?, discount_amount = ?, discount_reason = ?, final_total = ?, paid = 1, payment_status = 'Paid', payment_method = ?, updated_at = datetime('now')
            WHERE id = (
              SELECT id FROM sessions WHERE table_id = ? AND status = 'active' ORDER BY started_at DESC LIMIT 1
            )`,
      args: [
        params.durationMins,
        params.tableAmount,
        params.itemsAmount,
        params.discountAmount,
        params.discountReason || null,
        params.finalTotal,
        params.paymentMethod,
        params.tableId,
      ],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return true;
  } catch (err) {
    console.error("Failed to settle arena session in Turso:", err);
    return false;
  }
}


/** 16. Start Timed Floor Session (Atomic Server Guard & Snapshot) */
export async function startFloorSession(params: {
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
}): Promise<{ success: boolean; sessionId?: string; error?: string }> {
  try {
    const client = getTursoClient();

    // 1. Atomic Availability Guard
    const checkTable = await client.execute({
      sql: "SELECT status FROM club_tables WHERE id = ?",
      args: [params.tableId],
    });

    if (checkTable.rows.length > 0 && checkTable.rows[0].status === "playing") {
      return { success: false, error: "Table is already occupied by an active match." };
    }

    const sessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();
    const pCount = params.playerCount && params.playerCount > 0 ? params.playerCount : 2;
    const durationMins = params.durationMinutes && params.durationMinutes > 0
      ? params.durationMinutes
      : (params.durationChoice === "1h" ? 60 : 30);
    const scheduledEndIso = new Date(Date.now() + durationMins * 60000).toISOString();

    // 2. Insert Session with Rate Snapshot and Scheduled End
    await client.execute({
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
        params.playerName.trim(),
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
        params.managerName || "manager",
      ],
    });

    // 3. Mark Table Occupied
    await client.execute({
      sql: `UPDATE club_tables 
            SET status = 'playing', current_player = ?, current_phone = ?, player_count = ?,
                game_type = ?,
                session_started_at = ?, scheduled_end_at = ?, duration_choice = ?,
                current_session_id = ?, updated_at = datetime('now')
            WHERE id = ?`,
      args: [
        params.playerName.trim(),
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

    // 4. Record Audit Log
    await client.execute({
      sql: `INSERT INTO audit_logs (id, action, role, target_id, details) VALUES (?, ?, ?, ?, ?)`,
      args: [
        `audit_${Date.now()}`,
        "START_SESSION",
        "staff",
        params.tableId,
        JSON.stringify({
          sessionId,
          tableName: params.tableName,
          player: params.playerName,
          gameType: params.gameType,
          duration: params.durationChoice,
          price: params.rateSnapshot,
          manager: params.managerName || "manager",
        }),
      ],
    });

    if (typeof window !== "undefined") {
      const alertNotif = {
        id: `start-alert-${sessionId}-${Date.now()}`,
        title: `🟢 Match Started: ${params.tableName}`,
        body: `Match for "${params.playerName.trim()}" (${params.durationChoice} · ₹${params.rateSnapshot}) started by ${params.managerName || "manager"}.`,
        table_id: params.tableId,
        table_name: params.tableName,
        type: "session_start" as const,
        timestamp: Date.now(),
        read: false,
      };

      window.dispatchEvent(
        new CustomEvent("levelup_trigger_notif", { detail: alertNotif })
      );
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));

      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({
          type: "TRIGGER_FLOOR_ALERT",
          notif: alertNotif,
        });
        bc.postMessage({ type: "floor_update", action: "start_session", tableId: params.tableId });
        bc.close();
      } catch (e) {}
    }

    return { success: true, sessionId };
  } catch (err) {
    console.error("Failed to start floor session:", err);
    return { success: false, error: String(err) };
  }
}

/** 17. Extend Active Floor Session */
export async function extendFloorSession(params: {
  tableId: string;
  sessionId?: string;
  extensionChoice: "30m" | "1h";
  extensionMinutes?: number;
  extensionPrice: number;
  managerName?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getTursoClient();

    // Query active session
    let sess: any = null;
    if (params.sessionId) {
      const res = await client.execute({
        sql: "SELECT * FROM sessions WHERE id = ? AND status = 'active'",
        args: [params.sessionId],
      });
      sess = res.rows[0];
    }
    if (!sess) {
      const res = await client.execute({
        sql: "SELECT * FROM sessions WHERE table_id = ? AND status = 'active' ORDER BY started_at DESC LIMIT 1",
        args: [params.tableId],
      });
      sess = res.rows[0];
    }

    if (!sess) {
      return { success: false, error: "No active session found to extend." };
    }

    const extMins = params.extensionMinutes && params.extensionMinutes > 0
      ? params.extensionMinutes
      : (params.extensionChoice === "1h" ? 60 : 30);
    const currentEndMs = sess.scheduled_end_at ? new Date(sess.scheduled_end_at).getTime() : Date.now();
    // If time was already up, extend from now; otherwise extend from scheduled end
    const baseMs = Math.max(Date.now(), currentEndMs);
    const newScheduledEnd = new Date(baseMs + extMins * 60000).toISOString();

    // Update Session: scheduled_end_at, duration_minutes, extension_count, extension_amount, table_amount, final_total
    await client.execute({
      sql: `UPDATE sessions 
            SET scheduled_end_at = ?,
                duration_minutes = duration_minutes + ?,
                extension_count = COALESCE(extension_count, 0) + 1,
                extension_amount = COALESCE(extension_amount, 0) + ?,
                table_amount = table_amount + ?,
                final_total = final_total + ?,
                updated_at = datetime('now')
            WHERE id = ?`,
      args: [
        newScheduledEnd,
        extMins,
        params.extensionPrice,
        params.extensionPrice,
        params.extensionPrice,
        sess.id,
      ],
    });

    // Update club table scheduled end
    await client.execute({
      sql: "UPDATE club_tables SET scheduled_end_at = ?, updated_at = datetime('now') WHERE id = ?",
      args: [newScheduledEnd, params.tableId],
    });

    // Audit log
    await client.execute({
      sql: `INSERT INTO audit_logs (id, action, role, target_id, details) VALUES (?, ?, ?, ?, ?)`,
      args: [
        `audit_${Date.now()}`,
        "EXTEND_SESSION",
        "staff",
        params.tableId,
        JSON.stringify({
          sessionId: sess.id,
          extension: params.extensionChoice,
          price: params.extensionPrice,
          newEnd: newScheduledEnd,
          manager: params.managerName || "manager",
        }),
      ],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "extend_session", tableId: params.tableId });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to extend session:", err);
    return { success: false, error: String(err) };
  }
}

/** 18. Add F&B Snacks / Cigarettes / Drinks to Session */
export async function addSessionItems(params: {
  sessionId: string;
  tableId?: string;
  items: { productId: string; productName: string; quantity: number; unitPrice: number }[];
  managerName?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getTursoClient();
    let totalAdded = 0;

    for (const item of params.items) {
      if (item.quantity <= 0) continue;
      const itemId = `item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const lineTotal = item.quantity * item.unitPrice;
      totalAdded += lineTotal;

      await client.execute({
        sql: `INSERT INTO session_items (id, session_id, product_id, product_name, quantity, unit_price, total_price, added_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        args: [
          itemId,
          params.sessionId,
          item.productId,
          item.productName,
          item.quantity,
          item.unitPrice,
          lineTotal,
        ],
      });
    }

    // Update Session items_amount and final_total
    await client.execute({
      sql: `UPDATE sessions 
            SET items_amount = COALESCE(items_amount, 0) + ?,
                final_total = final_total + ?,
                updated_at = datetime('now')
            WHERE id = ?`,
      args: [totalAdded, totalAdded, params.sessionId],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "add_items", sessionId: params.sessionId });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to add session items:", err);
    return { success: false, error: String(err) };
  }
}

/** 19. Get Add-on Items for a Session */
export async function getSessionItems(sessionId: string): Promise<SessionItem[]> {
  try {
    const client = getTursoClient();
    const res = await client.execute({
      sql: "SELECT * FROM session_items WHERE session_id = ? ORDER BY added_at ASC",
      args: [sessionId],
    });

    return res.rows.map((r: any) => ({
      id: String(r.id),
      session_id: String(r.session_id),
      product_id: String(r.product_id),
      product_name: String(r.product_name),
      quantity: Number(r.quantity),
      unit_price: Number(r.unit_price),
      total_price: Number(r.total_price),
      added_at: String(r.added_at),
    }));
  } catch (err) {
    console.debug("Error loading session items:", err);
    return [];
  }
}

/** Internal Helper: Backfill prior historical session payment into payment_transactions when transitioning a legacy session */
async function ensurePriorSessionTransactions(client: ReturnType<typeof getTursoClient>, sess: any) {
  const sessId = String(sess.id);
  const existingCash = Number(sess.cash_paid || 0);
  const existingUpi = Number(sess.upi_paid || 0);
  const existingPaidTotal = existingCash + existingUpi;
  if (existingPaidTotal <= 0) return;

  const txCheck = await client.execute({
    sql: "SELECT count(*) as cnt FROM payment_transactions WHERE session_id = ?",
    args: [sessId],
  });
  const count = Number((txCheck.rows[0] as any)?.cnt || 0);
  if (count > 0) return;

  const priorMethod =
    existingCash > 0 && existingUpi > 0
      ? "split"
      : existingUpi > 0
      ? "upi"
      : "cash";
  const priorTimestamp = String(sess.ended_at || sess.started_at || new Date().toISOString());

  await client.execute({
    sql: `INSERT INTO payment_transactions (
            id, session_id, transaction_type, amount, cash_amount, upi_amount,
            payment_method, upi_reference, notes, recorded_by, recorded_at
          ) VALUES (?, ?, 'settlement', ?, ?, ?, ?, ?, 'Prior historical collection', ?, ?)`,
    args: [
      `tx_hist_${sessId}_${Date.now()}`,
      sessId,
      existingPaidTotal,
      existingCash,
      existingUpi,
      priorMethod,
      sess.upi_reference || null,
      sess.created_by || "manager",
      priorTimestamp,
    ],
  });
}

/** 20a. Record Advance / Partial Payment on Active Session (Without Ending Session) */
export async function recordAdvancePayment(params: {
  tableId: string;
  sessionId: string;
  cashReceived: number;
  upiReceived: number;
  upiReference?: string;
  notes?: string;
  managerName?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const cashAdd = Math.max(0, Number(params.cashReceived) || 0);
    const upiAdd = Math.max(0, Number(params.upiReceived) || 0);
    const addedTotal = cashAdd + upiAdd;
    if (addedTotal <= 0) {
      return { success: false, error: "Please enter an advance Cash or UPI amount greater than ₹0." };
    }

    const client = getTursoClient();
    const sessRes = await client.execute({
      sql: "SELECT * FROM sessions WHERE id = ? AND status = 'active'",
      args: [params.sessionId],
    });
    if (!sessRes.rows || sessRes.rows.length === 0) {
      return { success: false, error: "Active session not found." };
    }

    const sess: any = sessRes.rows[0];
    const finalTotal = Number(sess.final_total || 0);
    const existingCash = Number(sess.cash_paid || 0);
    const existingUpi = Number(sess.upi_paid || 0);
    const alreadyPaid = existingCash + existingUpi;
    const remainingDue = Math.max(0, finalTotal - alreadyPaid);

    if (addedTotal > remainingDue + 0.01) {
      return {
        success: false,
        error: `Advance payment (₹${addedTotal}) exceeds remaining session balance of ₹${remainingDue}.`,
      };
    }

    await ensurePriorSessionTransactions(client, sess);

    const newCash = existingCash + cashAdd;
    const newUpi = existingUpi + upiAdd;
    const newPaidTotal = newCash + newUpi;
    const isNowFull = newPaidTotal >= finalTotal;
    const paymentStatus: "Paid" | "Partially Paid" | "Unpaid" = isNowFull ? "Paid" : "Partially Paid";
    const paymentMethod = newCash > 0 && newUpi > 0 ? "split" : newUpi > 0 ? "upi" : "cash";
    const txMethod = cashAdd > 0 && upiAdd > 0 ? "split" : upiAdd > 0 ? "upi" : "cash";
    const nowIso = new Date().toISOString();
    const txId = `tx_adv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;

    await client.batch(
      [
        {
          sql: `INSERT INTO payment_transactions (
                  id, session_id, transaction_type, amount, cash_amount, upi_amount,
                  payment_method, upi_reference, notes, recorded_by, recorded_at
                ) VALUES (?, ?, 'advance', ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            txId,
            params.sessionId,
            addedTotal,
            cashAdd,
            upiAdd,
            txMethod,
            params.upiReference?.trim() || null,
            params.notes?.trim() || "Session advance payment",
            params.managerName || "manager",
            nowIso,
          ],
        },
        {
          sql: `UPDATE sessions
                SET cash_paid = ?,
                    upi_paid = ?,
                    paid = ?,
                    payment_status = ?,
                    payment_method = ?,
                    upi_reference = COALESCE(?, upi_reference),
                    updated_at = datetime('now')
                WHERE id = ?`,
          args: [
            newCash,
            newUpi,
            isNowFull ? 1 : 0,
            paymentStatus,
            paymentMethod,
            params.upiReference?.trim() || null,
            params.sessionId,
          ],
        },
        {
          sql: `INSERT INTO audit_logs (id, action, role, target_id, details) VALUES (?, ?, ?, ?, ?)`,
          args: [
            `audit_adv_${Date.now()}`,
            "ADVANCE_PAYMENT",
            "staff",
            params.tableId,
            JSON.stringify({
              sessionId: params.sessionId,
              cash: cashAdd,
              upi: upiAdd,
              totalAdvance: newPaidTotal,
              finalTotal,
              manager: params.managerName || "manager",
            }),
          ],
        },
      ],
      "write"
    );

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "advance_payment", tableId: params.tableId });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to record advance payment:", err);
    return { success: false, error: String(err) };
  }
}

/** 20. Settle Payment & Free Table (Cash, UPI, Mixed, or Udhar — Preserves Any Prior Advances) */
export async function collectFloorPayment(params: {
  tableId: string;
  sessionId: string;
  finalTotal: number;
  cashReceived: number;
  upiReceived: number;
  udharAmount: number;
  loserName?: string;
  upiReference?: string;
  discountAmount?: number;
  discountReason?: string;
  managerName?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getTursoClient();
    const cashAdd = Math.max(0, Number(params.cashReceived) || 0);
    const upiAdd = Math.max(0, Number(params.upiReceived) || 0);

    const sessRes = await client.execute({
      sql: "SELECT * FROM sessions WHERE id = ?",
      args: [params.sessionId],
    });
    const sess: any = sessRes.rows[0];
    const existingCash = Number(sess?.cash_paid || 0);
    const existingUpi = Number(sess?.upi_paid || 0);

    if (existingCash + existingUpi + cashAdd + upiAdd > params.finalTotal + 0.01) {
      const remainingDue = Math.max(0, params.finalTotal - existingCash - existingUpi);
      return {
        success: false,
        error: `Collected amount (₹${cashAdd + upiAdd}) exceeds remaining balance due (₹${remainingDue}).`,
      };
    }

    if (sess && existingCash + existingUpi > 0) {
      await ensurePriorSessionTransactions(client, sess);
    }

    const totalCash = existingCash + cashAdd;
    const totalUpi = existingUpi + upiAdd;
    const totalPaid = totalCash + totalUpi;
    const computedUdhar = Math.max(0, params.finalTotal - totalPaid);

    let paymentStatus: "Paid" | "Partially Paid" | "Unpaid" = "Paid";
    let isPaid = 1;

    if (computedUdhar > 0) {
      if (totalPaid > 0) {
        paymentStatus = "Partially Paid";
        isPaid = 0;
      } else {
        paymentStatus = "Unpaid";
        isPaid = 0;
      }
    }

    let paymentMethod = "cash";
    if (totalCash > 0 && totalUpi > 0) {
      paymentMethod = "split";
    } else if (totalUpi > 0) {
      paymentMethod = "upi";
    } else if (totalCash > 0) {
      paymentMethod = "cash";
    } else if (computedUdhar > 0) {
      paymentMethod = "udhar";
    }

    const nowIso = new Date().toISOString();
    const statements: { sql: string; args: any[] }[] = [
      {
        sql: `UPDATE sessions 
              SET status = 'completed',
                  ended_at = ?,
                  final_total = ?,
                  loser_name = ?,
                  discount_amount = ?,
                  discount_reason = ?,
                  cash_paid = ?,
                  upi_paid = ?,
                  udhar_amount = ?,
                  upi_reference = COALESCE(?, upi_reference),
                  paid = ?,
                  payment_status = ?,
                  payment_method = ?,
                  updated_at = datetime('now')
              WHERE id = ?`,
        args: [
          nowIso,
          params.finalTotal,
          params.loserName?.trim() || null,
          params.discountAmount || 0,
          params.discountReason || null,
          totalCash,
          totalUpi,
          computedUdhar,
          params.upiReference?.trim() || null,
          isPaid,
          paymentStatus,
          paymentMethod,
          params.sessionId,
        ],
      },
      {
        sql: `UPDATE club_tables 
              SET status = 'available',
                  current_player = NULL,
                  current_phone = NULL,
                  player_count = 2,
                  game_type = NULL,
                  session_started_at = NULL,
                  scheduled_end_at = NULL,
                  duration_choice = NULL,
                  current_session_id = NULL,
                  notes = NULL,
                  updated_at = datetime('now')
              WHERE id = ?`,
        args: [params.tableId],
      },
    ];

    if (cashAdd + upiAdd > 0) {
      const txMethod = cashAdd > 0 && upiAdd > 0 ? "split" : upiAdd > 0 ? "upi" : "cash";
      statements.push({
        sql: `INSERT INTO payment_transactions (
                id, session_id, transaction_type, amount, cash_amount, upi_amount,
                payment_method, upi_reference, notes, recorded_by, recorded_at
              ) VALUES (?, ?, 'settlement', ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          `tx_settle_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          params.sessionId,
          cashAdd + upiAdd,
          cashAdd,
          upiAdd,
          txMethod,
          params.upiReference?.trim() || null,
          params.loserName?.trim() ? `Frame payer: ${params.loserName.trim()}` : "Session settlement",
          params.managerName || "manager",
          nowIso,
        ],
      });
    }

    statements.push({
      sql: `INSERT INTO audit_logs (id, action, role, target_id, details) VALUES (?, ?, ?, ?, ?)`,
      args: [
        `audit_${Date.now()}`,
        "SETTLE_PAYMENT",
        "staff",
        params.tableId,
        JSON.stringify({
          sessionId: params.sessionId,
          finalTotal: params.finalTotal,
          cash: cashAdd,
          upi: upiAdd,
          totalCash,
          totalUpi,
          udhar: computedUdhar,
          method: paymentMethod,
          status: paymentStatus,
          manager: params.managerName || "manager",
        }),
      ],
    });

    await client.batch(statements, "write");

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "settle_payment", tableId: params.tableId });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to collect floor payment:", err);
    return { success: false, error: String(err) };
  }
}

/** 20b. Settle Remaining Payment / Udhar on an Existing Session Safely (Never Touches Active Tables) */
export async function settleSessionPayment(params: {
  sessionId: string;
  cashReceived: number;
  upiReceived: number;
  upiReference?: string;
  managerName?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const cashAdd = Math.max(0, Number(params.cashReceived) || 0);
    const upiAdd = Math.max(0, Number(params.upiReceived) || 0);
    const payTotal = cashAdd + upiAdd;
    if (payTotal <= 0) {
      return { success: false, error: "Please enter a payment amount greater than ₹0." };
    }

    const client = getTursoClient();
    const res = await client.execute({
      sql: "SELECT * FROM sessions WHERE id = ? AND status != 'voided'",
      args: [params.sessionId],
    });
    if (!res.rows || res.rows.length === 0) {
      return { success: false, error: "Session record not found." };
    }

    const sess: any = res.rows[0];
    const finalTotal = Number(sess.final_total || 0);
    const existingCash = Number(sess.cash_paid || 0);
    const existingUpi = Number(sess.upi_paid || 0);
    const remainingDue = Number(
      sess.udhar_amount != null && Number(sess.udhar_amount) > 0
        ? sess.udhar_amount
        : Math.max(0, finalTotal - existingCash - existingUpi)
    );

    if (payTotal > remainingDue + 0.01) {
      return {
        success: false,
        error: `Payment (₹${payTotal}) exceeds remaining Udhar balance of ₹${remainingDue}.`,
      };
    }

    await ensurePriorSessionTransactions(client, sess);

    const newCash = existingCash + cashAdd;
    const newUpi = existingUpi + upiAdd;
    const newUdhar = Math.max(0, remainingDue - payTotal);
    const isNowPaid = newUdhar === 0 ? 1 : 0;
    const newStatus = isNowPaid ? "Paid" : "Partially Paid";
    const paymentMethod = newCash > 0 && newUpi > 0 ? "split" : newUpi > 0 ? "upi" : "cash";
    const txMethod = cashAdd > 0 && upiAdd > 0 ? "split" : upiAdd > 0 ? "upi" : "cash";
    const nowIso = new Date().toISOString();

    await client.batch(
      [
        {
          sql: `INSERT INTO payment_transactions (
                  id, session_id, transaction_type, amount, cash_amount, upi_amount,
                  payment_method, upi_reference, notes, recorded_by, recorded_at
                ) VALUES (?, ?, 'udhar_collection', ?, ?, ?, ?, ?, 'Remaining balance / Udhar settlement', ?, ?)`,
          args: [
            `tx_udhar_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            params.sessionId,
            payTotal,
            cashAdd,
            upiAdd,
            txMethod,
            params.upiReference?.trim() || null,
            params.managerName || "manager",
            nowIso,
          ],
        },
        {
          sql: `UPDATE sessions
                SET paid = ?,
                    payment_status = ?,
                    payment_method = ?,
                    cash_paid = ?,
                    upi_paid = ?,
                    udhar_amount = ?,
                    upi_reference = COALESCE(?, upi_reference),
                    updated_at = datetime('now')
                WHERE id = ?`,
          args: [
            isNowPaid,
            newStatus,
            paymentMethod,
            newCash,
            newUpi,
            newUdhar,
            params.upiReference?.trim() || null,
            params.sessionId,
          ],
        },
        {
          sql: `INSERT INTO audit_logs (id, action, role, target_id, details) VALUES (?, ?, ?, ?, ?)`,
          args: [
            `audit_udhar_sess_${Date.now()}`,
            "COLLECT_UDHAR",
            "staff",
            params.sessionId,
            JSON.stringify({
              sessionId: params.sessionId,
              customer: sess.customer_name,
              amountCollected: payTotal,
              cash: cashAdd,
              upi: upiAdd,
              remainingUdhar: newUdhar,
              manager: params.managerName || "manager",
              timestamp: nowIso,
            }),
          ],
        },
      ],
      "write"
    );

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "settle_udhar" });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to settle session payment:", err);
    return { success: false, error: String(err) };
  }
}

/** 20c. Refund or Cancel Session With Refund Tracking */
export async function refundSessionPayment(params: {
  sessionId: string;
  refundAmount: number;
  paymentMethod: "cash" | "upi";
  cancelSession?: boolean;
  reason?: string;
  managerName?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const refAmt = Number(params.refundAmount);
    if (isNaN(refAmt) || refAmt <= 0) {
      return { success: false, error: "Refund amount must be greater than ₹0." };
    }

    const client = getTursoClient();
    const res = await client.execute({
      sql: "SELECT * FROM sessions WHERE id = ? AND status != 'voided'",
      args: [params.sessionId],
    });
    if (!res.rows || res.rows.length === 0) {
      return { success: false, error: "Session not found or already voided." };
    }

    const sess: any = res.rows[0];
    const existingCash = Number(sess.cash_paid || 0);
    const existingUpi = Number(sess.upi_paid || 0);
    const maxRefund = existingCash + existingUpi;

    if (refAmt > maxRefund + 0.01) {
      return {
        success: false,
        error: `Refund (₹${refAmt}) cannot exceed total collected amount (₹${maxRefund}).`,
      };
    }

    await ensurePriorSessionTransactions(client, sess);

    let refCash = 0;
    let refUpi = 0;
    if (params.paymentMethod === "cash") {
      refCash = Math.min(refAmt, existingCash);
      refUpi = Math.max(0, refAmt - refCash);
    } else {
      refUpi = Math.min(refAmt, existingUpi);
      refCash = Math.max(0, refAmt - refUpi);
    }

    const newCash = Math.max(0, existingCash - refCash);
    const newUpi = Math.max(0, existingUpi - refUpi);
    const newPaidTotal = newCash + newUpi;
    const finalTotal = Number(sess.final_total || 0);
    const nowIso = new Date().toISOString();

    const newStatus = params.cancelSession ? "voided" : String(sess.status);
    const newPaymentStatus: "Paid" | "Partially Paid" | "Unpaid" =
      newPaidTotal <= 0 ? "Unpaid" : newPaidTotal >= finalTotal ? "Paid" : "Partially Paid";
    const newUdhar = params.cancelSession ? 0 : Math.max(0, finalTotal - newPaidTotal);

    const statements: { sql: string; args: any[] }[] = [
      {
        sql: `INSERT INTO payment_transactions (
                id, session_id, transaction_type, amount, cash_amount, upi_amount,
                payment_method, notes, recorded_by, recorded_at
              ) VALUES (?, ?, 'refund', ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          `tx_refund_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          params.sessionId,
          -refAmt,
          -refCash,
          -refUpi,
          params.paymentMethod,
          params.reason?.trim() || (params.cancelSession ? "Cancelled booking refund" : "Partial refund"),
          params.managerName || "owner",
          nowIso,
        ],
      },
      {
        sql: `UPDATE sessions
              SET status = ?,
                  cash_paid = ?,
                  upi_paid = ?,
                  udhar_amount = ?,
                  paid = ?,
                  payment_status = ?,
                  updated_at = datetime('now')
              WHERE id = ?`,
        args: [
          newStatus,
          newCash,
          newUpi,
          newUdhar,
          newPaidTotal >= finalTotal && !params.cancelSession ? 1 : 0,
          newPaymentStatus,
          params.sessionId,
        ],
      },
    ];

    if (params.cancelSession && sess.table_id && sess.status === "active") {
      statements.push({
        sql: `UPDATE club_tables
              SET status = 'available', current_player = NULL, current_phone = NULL,
                  player_count = 2, game_type = NULL, session_started_at = NULL,
                  scheduled_end_at = NULL, duration_choice = NULL, current_session_id = NULL,
                  notes = NULL, updated_at = datetime('now')
              WHERE id = ? AND current_session_id = ?`,
        args: [sess.table_id, params.sessionId],
      });
    }

    statements.push({
      sql: `INSERT INTO audit_logs (id, action, role, target_id, details) VALUES (?, ?, ?, ?, ?)`,
      args: [
        `audit_refund_${Date.now()}`,
        "REFUND_PAYMENT",
        "owner",
        params.sessionId,
        JSON.stringify({
          sessionId: params.sessionId,
          refundAmount: refAmt,
          method: params.paymentMethod,
          cancelled: Boolean(params.cancelSession),
          reason: params.reason || "Refund issued",
          manager: params.managerName || "owner",
          timestamp: nowIso,
        }),
      ],
    });

    await client.batch(statements, "write");

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
    }
    return { success: true };
  } catch (err) {
    console.error("Failed to refund session payment:", err);
    return { success: false, error: String(err) };
  }
}

/** 21. Remove specific Add-on item from Session */
export async function removeSessionItem(params: {
  itemId: string;
  sessionId: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getTursoClient();

    // Query item to get line total
    const itemRes = await client.execute({
      sql: "SELECT total_price FROM session_items WHERE id = ? AND session_id = ?",
      args: [params.itemId, params.sessionId],
    });

    if (itemRes.rows.length === 0) {
      return { success: false, error: "Item not found." };
    }

    const itemPrice = Number(itemRes.rows[0].total_price || 0);

    // Delete item
    await client.execute({
      sql: "DELETE FROM session_items WHERE id = ? AND session_id = ?",
      args: [params.itemId, params.sessionId],
    });

    // Deduct from session totals
    await client.execute({
      sql: `UPDATE sessions 
            SET items_amount = MAX(0, COALESCE(items_amount, 0) - ?),
                final_total = MAX(0, final_total - ?),
                updated_at = datetime('now')
            WHERE id = ?`,
      args: [itemPrice, itemPrice, params.sessionId],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "remove_item", sessionId: params.sessionId });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to remove session item:", err);
    return { success: false, error: String(err) };
  }
}

/** 22. Void or Delete Session (Notifies Owner & Logs Audit) */
export async function voidOrDeleteSession(params: {
  sessionId: string;
  tableId: string;
  tableName: string;
  playerName?: string;
  managerName?: string;
  reason?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getTursoClient();

    // 1. Reset Table status to available
    await client.execute({
      sql: `UPDATE club_tables 
            SET status = 'available',
                current_player = NULL,
                current_phone = NULL,
                session_started_at = NULL,
                scheduled_end_at = NULL,
                duration_choice = NULL,
                current_session_id = NULL,
                notes = NULL,
                updated_at = datetime('now')
            WHERE id = ?`,
      args: [params.tableId],
    });

    // 2. Permanently remove session items, payment transactions, and session record
    try {
      await client.execute({
        sql: "DELETE FROM payment_transactions WHERE session_id = ?",
        args: [params.sessionId],
      });
      await client.execute({
        sql: "DELETE FROM session_items WHERE session_id = ?",
        args: [params.sessionId],
      });
      await client.execute({
        sql: "DELETE FROM sessions WHERE id = ?",
        args: [params.sessionId],
      });
    } catch (sessionErr) {
      console.warn("Session delete fallback:", sessionErr);
    }

    // 3. Insert critical audit trail log for Owner oversight
    const auditId = `audit_void_${Date.now()}`;
    await client.execute({
      sql: `INSERT INTO audit_logs (id, action, role, target_id, details) VALUES (?, ?, ?, ?, ?)`,
      args: [
        auditId,
        "VOID_SESSION",
        "staff",
        params.sessionId,
        JSON.stringify({
          tableId: params.tableId,
          tableName: params.tableName,
          player: params.playerName || "Walk-in",
          deletedBy: params.managerName || "manager",
          reason: params.reason || "Manual session deletion",
          timestamp: new Date().toISOString(),
        }),
      ],
    });

    // 4. Trigger alert notification for Owner
    if (typeof window !== "undefined") {
      const alertNotif = {
        id: `void-alert-${params.sessionId}-${Date.now()}`,
        title: `⚠️ Match Deleted: ${params.tableName}`,
        body: `Match for "${params.playerName || "Walk-in"}" was deleted by ${params.managerName || "manager"}.`,
        table_id: params.tableId,
        table_name: params.tableName,
        type: "session_end" as const,
        timestamp: Date.now(),
        read: false,
      };

      window.dispatchEvent(
        new CustomEvent("levelup_trigger_notif", { detail: alertNotif })
      );
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));

      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({
          type: "TRIGGER_FLOOR_ALERT",
          notif: alertNotif,
        });
        bc.postMessage({ type: "floor_update", action: "void_session", tableId: params.tableId });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to void session:", err);
    return { success: false, error: String(err) };
  }
}

/** 22b. Delete Customer Record and all associated match entries */
export async function deleteCustomerRecord(params: {
  customerName: string;
  customerPhone?: string;
  managerName?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getTursoClient();

    // 1. Find all sessions for this customer name or phone
    const qPhone = params.customerPhone && params.customerPhone.trim() !== "null" ? params.customerPhone.trim() : null;
    const res = await client.execute({
      sql: `SELECT id, table_id FROM sessions 
            WHERE customer_name = ? 
               OR (customer_phone IS NOT NULL AND customer_phone != '' AND customer_phone = ?)`,
      args: [params.customerName.trim(), qPhone || "NO_MATCH_PHONE"],
    });

    for (const r of res.rows as any[]) {
      const sId = String(r.id);
      const tId = String(r.table_id);

      await client.execute({ sql: "DELETE FROM payment_transactions WHERE session_id = ?", args: [sId] });
      await client.execute({ sql: "DELETE FROM session_items WHERE session_id = ?", args: [sId] });
      await client.execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sId] });

      // Free table if this session was active
      await client.execute({
        sql: `UPDATE club_tables 
              SET status = 'available', current_player = NULL, current_phone = NULL,
                  session_started_at = NULL, scheduled_end_at = NULL, duration_choice = NULL,
                  current_session_id = NULL, updated_at = datetime('now')
              WHERE current_session_id = ?`,
        args: [sId],
      });
    }

    // Record audit
    await client.execute({
      sql: `INSERT INTO audit_logs (id, action, role, details) VALUES (?, ?, ?, ?)`,
      args: [
        `audit_del_cust_${Date.now()}`,
        "DELETE_CUSTOMER",
        "staff",
        JSON.stringify({
          customer: params.customerName,
          phone: params.customerPhone,
          deletedBy: params.managerName || "manager",
          timestamp: new Date().toISOString(),
        }),
      ],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "delete_customer" });
        bc.close();
      } catch (e) {}
    }

    return { success: true };
  } catch (err) {
    console.error("Failed to delete customer:", err);
    return { success: false, error: String(err) };
  }
}

/** 23. Settle Customer Outstanding Udhar */
export async function settleCustomerUdhar(params: {
  customerName: string;
  customerPhone?: string;
  amountCollected: number;
  paymentMethod: "cash" | "upi";
  upiReference?: string;
  managerName?: string;
}): Promise<{ success: boolean; settledAmount?: number; error?: string }> {
  try {
    const client = getTursoClient();

    // 1. Fetch unpaid or partial sessions for this customer
    const res = await client.execute({
      sql: `SELECT id, final_total, cash_paid, upi_paid, udhar_amount, started_at, ended_at, upi_reference, created_by, status
            FROM sessions
            WHERE (customer_name = ? OR (customer_phone IS NOT NULL AND customer_phone != '' AND customer_phone = ?))
              AND (paid = 0 OR udhar_amount > 0)
              AND status = 'completed'
            ORDER BY started_at ASC`,
      args: [params.customerName, params.customerPhone || params.customerName],
    });

    let remainingToApply = params.amountCollected;
    let totalSettled = 0;
    const nowIso = new Date().toISOString();

    for (const row of res.rows as any[]) {
      if (remainingToApply <= 0) break;
      const sessId = String(row.id);
      const finalTot = Number(row.final_total || 0);
      const existingCash = Number(row.cash_paid || 0);
      const existingUpi = Number(row.upi_paid || 0);
      const existingUdhar = Number(row.udhar_amount ?? Math.max(0, finalTot - existingCash - existingUpi));

      if (existingUdhar <= 0) continue;

      await ensurePriorSessionTransactions(client, row);

      const applyAmt = Math.min(remainingToApply, existingUdhar);
      const newUdhar = Math.max(0, existingUdhar - applyAmt);
      const isNowPaid = newUdhar === 0 ? 1 : 0;
      const newStatus = isNowPaid ? "Paid" : "Partially Paid";
      const cashAdd = params.paymentMethod === "cash" ? applyAmt : 0;
      const upiAdd = params.paymentMethod === "upi" ? applyAmt : 0;
      const newCash = existingCash + cashAdd;
      const newUpi = existingUpi + upiAdd;
      const newMethod = newCash > 0 && newUpi > 0 ? "split" : newUpi > 0 ? "upi" : "cash";

      await client.batch(
        [
          {
            sql: `INSERT INTO payment_transactions (
                    id, session_id, transaction_type, amount, cash_amount, upi_amount,
                    payment_method, upi_reference, notes, recorded_by, recorded_at
                  ) VALUES (?, ?, 'udhar_collection', ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              `tx_udhar_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
              sessId,
              applyAmt,
              cashAdd,
              upiAdd,
              params.paymentMethod,
              params.upiReference || null,
              `Udhar settlement (${params.customerName})`,
              params.managerName || "manager",
              nowIso,
            ],
          },
          {
            sql: `UPDATE sessions
                  SET paid = ?,
                      payment_status = ?,
                      payment_method = ?,
                      cash_paid = ?,
                      upi_paid = ?,
                      udhar_amount = ?,
                      upi_reference = COALESCE(?, upi_reference),
                      updated_at = datetime('now')
                  WHERE id = ?`,
            args: [
              isNowPaid,
              newStatus,
              newMethod,
              newCash,
              newUpi,
              newUdhar,
              params.upiReference || null,
              sessId,
            ],
          },
        ],
        "write"
      );

      remainingToApply -= applyAmt;
      totalSettled += applyAmt;
    }

    // 2. Insert audit log
    await client.execute({
      sql: `INSERT INTO audit_logs (id, action, role, details) VALUES (?, ?, ?, ?)`,
      args: [
        `audit_udhar_${Date.now()}`,
        "COLLECT_UDHAR",
        "staff",
        JSON.stringify({
          customer: params.customerName,
          phone: params.customerPhone,
          amountCollected: params.amountCollected,
          method: params.paymentMethod,
          upiRef: params.upiReference,
          manager: params.managerName || "manager",
          timestamp: new Date().toISOString(),
        }),
      ],
    });

    // 3. Trigger alert notification for Owner
    if (typeof window !== "undefined") {
      const alertNotif = {
        id: `udhar-collect-${Date.now()}`,
        title: `💵 Udhar Collected: ${params.customerName}`,
        body: `₹${params.amountCollected} collected via ${params.paymentMethod.toUpperCase()} by ${params.managerName || "manager"}.`,
        type: "session_end" as const,
        timestamp: Date.now(),
        read: false,
      };

      window.dispatchEvent(new CustomEvent("levelup_trigger_notif", { detail: alertNotif }));
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));

      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({
          type: "TRIGGER_FLOOR_ALERT",
          notif: alertNotif,
        });
        bc.postMessage({ type: "floor_update", action: "settle_udhar" });
        bc.close();
      } catch (e) {}
    }

    return { success: true, settledAmount: totalSettled };
  } catch (err) {
    console.error("Failed to settle customer udhar:", err);
    return { success: false, error: String(err) };
  }
}

/** 21. Quick Cafe / Cigg & Chips Orders (Direct Counter Sales without Table) */
export async function createCafeQuickOrder(params: {
  customerName: string;
  customerPhone?: string;
  items: {
    name: string;
    category: "Drinks" | "Snacks" | "Cigarettes" | "Other" | string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
  }[];
  paymentMethod: "cash" | "upi" | "udhar" | "split";
  cashPaid?: number;
  upiPaid?: number;
  udharAmount?: number;
  upiReference?: string;
  discountAmount?: number;
  notes?: string;
  managerName?: string;
}): Promise<{ success: boolean; sessionId?: string; error?: string }> {
  try {
    const client = getTursoClient();
    const sessionId = `cafe_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const nowIso = new Date().toISOString();

    const itemsTotal = params.items.reduce((acc, it) => acc + (it.totalPrice || 0), 0);
    const discount = Math.max(0, params.discountAmount || 0);
    const finalTotal = Math.max(0, itemsTotal - discount);

    const isFullUdhar = params.paymentMethod === "udhar" || (params.udharAmount != null && params.udharAmount >= finalTotal && (!params.cashPaid && !params.upiPaid));
    const isPaid = !isFullUdhar && (!params.udharAmount || params.udharAmount <= 0);
    const paymentStatus = isPaid ? "Paid" : (params.udharAmount && params.udharAmount > 0 && params.udharAmount < finalTotal ? "Partially Paid" : "Unpaid");

    await client.execute({
      sql: `INSERT INTO sessions (
              id, table_id, table_name, table_kind, customer_name, customer_phone,
              hourly_rate, rate_snapshot, started_at, ended_at, duration_choice, duration_minutes,
              table_amount, items_amount, discount_amount, final_total, status, paid,
              payment_status, payment_method, cash_paid, upi_paid, udhar_amount, upi_reference,
              created_by
            ) VALUES (?, 'counter-cafe', 'Cafe Counter (Cigg, Drinks & Chips)', 'Cafe', ?, ?,
                     0, 0, ?, ?, 'quick', 0,
                     0, ?, ?, ?, 'completed', ?,
                     ?, ?, ?, ?, ?, ?,
                     ?)`,
      args: [
        sessionId,
        params.customerName.trim() || "Walk-in Counter Customer",
        params.customerPhone ? params.customerPhone.trim() : null,
        nowIso,
        nowIso,
        itemsTotal,
        discount,
        finalTotal,
        isPaid ? 1 : 0,
        paymentStatus,
        params.paymentMethod,
        params.cashPaid || 0,
        params.upiPaid || 0,
        params.udharAmount != null ? params.udharAmount : (isFullUdhar ? finalTotal : 0),
        params.upiReference || null,
        params.managerName || "manager",
      ],
    });

    // Insert items into session_items
    for (const it of params.items) {
      const itemId = `item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      await client.execute({
        sql: `INSERT INTO session_items (id, session_id, product_name, quantity, unit_price, total_price)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [
          itemId,
          sessionId,
          `${it.name} (${it.category})`,
          it.quantity,
          it.unitPrice,
          it.totalPrice,
        ],
      });
    }

    // Insert payment transaction if cash or UPI was collected immediately
    const cafeCollected = (params.cashPaid || 0) + (params.upiPaid || 0);
    if (cafeCollected > 0) {
      await client.execute({
        sql: `INSERT INTO payment_transactions (
                id, session_id, transaction_type, amount, cash_amount, upi_amount,
                payment_method, upi_reference, notes, recorded_by, recorded_at
              ) VALUES (?, ?, 'cafe', ?, ?, ?, ?, ?, 'Cafe counter sale', ?, ?)`,
        args: [
          `tx_cafe_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          sessionId,
          cafeCollected,
          params.cashPaid || 0,
          params.upiPaid || 0,
          params.paymentMethod,
          params.upiReference || null,
          params.managerName || "manager",
          nowIso,
        ],
      });
    }

    // Audit log
    await client.execute({
      sql: `INSERT INTO audit_logs (id, action, role, details) VALUES (?, ?, ?, ?)`,
      args: [
        `audit_${Date.now()}`,
        "CAFE_ORDER",
        "staff",
        JSON.stringify({
          sessionId,
          customer: params.customerName,
          itemsCount: params.items.length,
          total: finalTotal,
          paymentMethod: params.paymentMethod,
          manager: params.managerName || "manager",
        }),
      ],
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("levelup_floor_update"));
      try {
        const bc = new BroadcastChannel("levelup_floor_sync");
        bc.postMessage({ type: "floor_update", action: "cafe_order", sessionId });
        bc.close();
      } catch (e) {}
    }

    return { success: true, sessionId };
  } catch (err: any) {
    console.error("Failed to create cafe order:", err);
    return { success: false, error: err.message || "Failed to record cafe sale." };
  }
}

/** 22. Get Aggregated Udhar Debtors List (For Owner & Manager) */
export async function getUdharDebtors(): Promise<UdharDebtor[]> {
  try {
    const client = getTursoClient();
    const res = await client.execute(`
      SELECT id, table_name, table_kind, game_type, customer_name, customer_phone, loser_name,
             final_total, cash_paid, upi_paid, udhar_amount, started_at, discount_reason, payment_status, paid, payment_method
      FROM sessions
      WHERE status = 'completed'
        AND (paid = 0 OR payment_status != 'Paid' OR COALESCE(udhar_amount, 0) > 0)
      ORDER BY started_at DESC
    `);

    const map = new Map<string, UdharDebtor>();

    for (const r of res.rows as any[]) {
      const name = String(r.customer_name || "Walk-in").trim();
      const phone = r.customer_phone && String(r.customer_phone) !== "null" ? String(r.customer_phone).trim() : undefined;
      const key = phone ? `${name.toLowerCase()}_${phone}` : name.toLowerCase();
      const amount = Number(r.final_total || 0);
      const alreadyPaid = Number(r.cash_paid || 0) + Number(r.upi_paid || 0);
      const udharAmt = Number(
        r.udhar_amount != null && Number(r.udhar_amount) > 0
          ? r.udhar_amount
          : (!r.paid ? Math.max(0, amount - alreadyPaid) : 0)
      );

      if (udharAmt <= 0) continue;

      if (!map.has(key)) {
        map.set(key, {
          customerName: name,
          customerPhone: phone,
          totalUdhar: 0,
          lastDate: String(r.started_at),
          sessionCount: 0,
          sessions: [],
        });
      }

      const debtor = map.get(key)!;
      debtor.totalUdhar += udharAmt;
      debtor.sessionCount += 1;
      debtor.sessions.push({
        sessionId: String(r.id),
        table: String(r.table_name || "Table"),
        tableKind: r.table_kind as TableKind,
        gameType: r.game_type ? String(r.game_type) : undefined,
        startedAt: String(r.started_at),
        amount,
        udharAmount: udharAmt,
        notes: r.loser_name ? `Payer: ${String(r.loser_name)}` : (r.discount_reason ? String(r.discount_reason) : undefined),
      });

      if (new Date(String(r.started_at)) > new Date(debtor.lastDate)) {
        debtor.lastDate = String(r.started_at);
      }
    }

    return Array.from(map.values()).sort((a, b) => b.totalUdhar - a.totalUdhar);
  } catch (err) {
    console.error("Failed to get udhar debtors:", err);
    return [];
  }
}

/** 24. Comprehensive Financial Report & Day-Wise Ledger (Database-Level Filtering in Club Timezone) */
export async function getFinancialReport(params: {
  startDate: string;
  endDate: string;
}): Promise<FinancialReportResult> {
  const { startDate, endDate } = params;
  const empty: FinancialReportResult = {
    startDate,
    endDate,
    timezone: CLUB_TIMEZONE,
    totalRevenue: 0,
    cashCollected: 0,
    digitalCollected: 0,
    totalRefunds: 0,
    totalExpenses: 0,
    netProfit: 0,
    totalBilled: 0,
    pendingUdharInRange: 0,
    bookingsCount: 0,
    transactionCount: 0,
    dailyBreakdown: [],
    categoryBreakdown: {
      Royal: { count: 0, billed: 0, collected: 0 },
      Snooker: { count: 0, billed: 0, collected: 0 },
      Pool: { count: 0, billed: 0, collected: 0 },
    },
    transactions: [],
    expenses: [],
    sessions: [],
  };

  if (!startDate || !endDate || startDate > endDate) {
    return empty;
  }

  try {
    const client = getTursoClient();

    // 1. Query actual payment transactions in the inclusive IST date range
    //    Exclude 'void' entries and voided sessions that lack refund records
    // 2. Query legacy sessions without payment_transactions (collected or started in range)
    // 3. Query sessions with payment_transactions started in range (for bookings/category/udhar breakdown)
    // 4. Query expenses directly in [startDate, endDate]
    const [txRes, legacySessRes, trackedSessRes, expRes] = await Promise.all([
      client.execute({
        sql: `SELECT pt.*, s.table_name, s.table_kind, s.game_type, s.customer_name, s.loser_name,
                     s.customer_phone, s.final_total, s.status as session_status
              FROM payment_transactions pt
              LEFT JOIN sessions s ON pt.session_id = s.id
              WHERE date(pt.recorded_at, '+330 minutes') >= ?
                AND date(pt.recorded_at, '+330 minutes') <= ?
                AND pt.transaction_type != 'void'
                AND (
                  s.id IS NULL
                  OR s.status != 'voided'
                  OR EXISTS (
                    SELECT 1 FROM payment_transactions pt2
                    WHERE pt2.session_id = pt.session_id AND pt2.transaction_type = 'refund'
                  )
                )
              ORDER BY pt.recorded_at DESC`,
        args: [startDate, endDate],
      }),
      client.execute({
        sql: `SELECT * FROM sessions s
              WHERE s.status != 'voided'
                AND NOT EXISTS (SELECT 1 FROM payment_transactions pt WHERE pt.session_id = s.id)
                AND (
                  (
                    (COALESCE(s.cash_paid, 0) + COALESCE(s.upi_paid, 0)) > 0
                    AND date(COALESCE(s.ended_at, s.started_at), '+330 minutes') >= ?
                    AND date(COALESCE(s.ended_at, s.started_at), '+330 minutes') <= ?
                  )
                  OR (
                    date(s.started_at, '+330 minutes') >= ?
                    AND date(s.started_at, '+330 minutes') <= ?
                  )
                )
              ORDER BY s.started_at DESC`,
        args: [startDate, endDate, startDate, endDate],
      }),
      client.execute({
        sql: `SELECT * FROM sessions s
              WHERE s.status != 'voided'
                AND EXISTS (SELECT 1 FROM payment_transactions pt WHERE pt.session_id = s.id)
                AND date(s.started_at, '+330 minutes') >= ?
                AND date(s.started_at, '+330 minutes') <= ?
              ORDER BY s.started_at DESC`,
        args: [startDate, endDate],
      }),
      client.execute({
        sql: `SELECT * FROM expenses
              WHERE date(COALESCE(NULLIF(expense_date, ''), created_at), '+330 minutes') >= ?
                AND date(COALESCE(NULLIF(expense_date, ''), created_at), '+330 minutes') <= ?
              ORDER BY expense_date DESC, created_at DESC`,
        args: [startDate, endDate],
      }),
    ]);

    const dailyMap = new Map<string, DailyFinancialSummary>();
    const ensureDay = (dateKey: string): DailyFinancialSummary => {
      if (!dailyMap.has(dateKey)) {
        dailyMap.set(dateKey, {
          date: dateKey,
          revenue: 0,
          cashRevenue: 0,
          digitalRevenue: 0,
          refunds: 0,
          expenses: 0,
          netProfit: 0,
          bookingsCount: 0,
          transactionCount: 0,
          expenseCount: 0,
        });
      }
      return dailyMap.get(dateKey)!;
    };

    // Pre-seed calendar days when range is <= 62 days so zero-activity days appear cleanly in daily view
    const calendarDays = enumerateDateRange(startDate, endDate, 62);
    if (calendarDays.length > 0) {
      for (const d of calendarDays) {
        ensureDay(d);
      }
    }

    const transactions: PaymentTransaction[] = [];
    let totalRevenue = 0;
    let cashCollected = 0;
    let digitalCollected = 0;
    let totalRefunds = 0;
    const collectedBySessionId = new Map<string, number>();
    const categoryBreakdown: Record<string, { count: number; billed: number; collected: number }> = {
      Royal: { count: 0, billed: 0, collected: 0 },
      Snooker: { count: 0, billed: 0, collected: 0 },
      Pool: { count: 0, billed: 0, collected: 0 },
    };

    // A. Process recorded payment_transactions in range (attributed strictly to IST calendar date of recorded_at)
    for (const r of txRes.rows as any[]) {
      const recAt = String(r.recorded_at);
      const dayKey = toClubDateStr(recAt);
      if (dayKey < startDate || dayKey > endDate) continue;

      const amt = Number(r.amount || 0);
      const cashAmt = Number(r.cash_amount || 0);
      const upiAmt = Number(r.upi_amount || 0);
      const txType = String(r.transaction_type) as PaymentTransaction["transaction_type"];
      const sessId = String(r.session_id);

      const tx: PaymentTransaction = {
        id: String(r.id),
        session_id: sessId,
        transaction_type: txType,
        amount: amt,
        cash_amount: cashAmt,
        upi_amount: upiAmt,
        payment_method: String(r.payment_method || "cash"),
        upi_reference: r.upi_reference ? String(r.upi_reference) : undefined,
        notes: r.notes ? String(r.notes) : undefined,
        recorded_by: String(r.recorded_by || "manager"),
        recorded_at: recAt,
        table_name: r.table_name ? String(r.table_name) : undefined,
        table_kind: r.table_kind ? String(r.table_kind) : undefined,
        game_type: r.game_type ? String(r.game_type) : undefined,
        customer_name: r.customer_name ? String(r.customer_name) : undefined,
        loser_name: r.loser_name ? String(r.loser_name) : undefined,
        customer_phone: r.customer_phone ? String(r.customer_phone) : undefined,
        session_total: r.final_total != null ? Number(r.final_total) : undefined,
      };
      transactions.push(tx);

      const dayRow = ensureDay(dayKey);
      dayRow.revenue += amt;
      dayRow.cashRevenue += cashAmt;
      dayRow.digitalRevenue += upiAmt;
      dayRow.transactionCount += 1;
      if (txType === "refund" || amt < 0) {
        const refVal = Math.abs(amt);
        dayRow.refunds += refVal;
        totalRefunds += refVal;
      }

      const txCat = r.table_kind ? String(r.table_kind) : (txType === "cafe" ? "Cafe" : "Snooker");
      if (!categoryBreakdown[txCat]) {
        categoryBreakdown[txCat] = { count: 0, billed: 0, collected: 0 };
      }
      categoryBreakdown[txCat].collected += amt;

      totalRevenue += amt;
      cashCollected += cashAmt;
      digitalCollected += upiAmt;
      collectedBySessionId.set(sessId, (collectedBySessionId.get(sessId) || 0) + amt);
    }

    // B. Process legacy sessions without payment_transactions (preserve historical financial records untouched)
    const sessionsMap = new Map<string, SessionRow>();

    const mapSessionRow = (s: any): SessionRow => {
      const start = new Date(String(s.started_at));
      const end = s.ended_at ? new Date(String(s.ended_at)) : new Date();
      const diffMins = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60000));
      const hours = Math.floor(diffMins / 60);
      const mins = diffMins % 60;
      return {
        id: String(s.id),
        table_id: String(s.table_id || "table"),
        table: String(s.table_name || "Arena Table"),
        table_kind: (s.table_kind as any) || "Snooker",
        game_type: s.game_type ? String(s.game_type) : undefined,
        player: String(s.customer_name || "Walk-in Player"),
        phone: s.customer_phone && String(s.customer_phone) !== "null" ? String(s.customer_phone) : undefined,
        player_count: s.player_count != null ? Number(s.player_count) : undefined,
        loser_name: s.loser_name ? String(s.loser_name) : undefined,
        extra_player_fee: s.extra_player_fee != null ? Number(s.extra_player_fee) : 0,
        hourly_rate: Number(s.hourly_rate || 0),
        rate_snapshot: Number(s.rate_snapshot || s.hourly_rate || 0),
        started_at: String(s.started_at),
        ended_at: s.ended_at ? String(s.ended_at) : undefined,
        duration: hours > 0 ? `${hours}h ${mins}m` : `${mins}m`,
        duration_minutes: Number(s.duration_minutes || diffMins),
        table_amount: Number(s.table_amount || 0),
        items_amount: Number(s.items_amount || 0),
        discount_amount: Number(s.discount_amount || 0),
        discount_reason: s.discount_reason ? String(s.discount_reason) : undefined,
        amount: Number(s.final_total || 0),
        paid: Boolean(s.paid),
        payment_status: (s.payment_status as SessionRow["payment_status"]) || (s.paid ? "Paid" : "Unpaid"),
        payment_method: s.payment_method || "cash",
        created_by: String(s.created_by || "manager"),
        status: (s.status as SessionRow["status"]) || "active",
        cash_paid: s.cash_paid != null ? Number(s.cash_paid) : 0,
        upi_paid: s.upi_paid != null ? Number(s.upi_paid) : 0,
        udhar_amount: s.udhar_amount != null ? Number(s.udhar_amount) : 0,
        upi_reference: s.upi_reference ? String(s.upi_reference) : undefined,
      };
    };

    for (const r of legacySessRes.rows as any[]) {
      const sess = mapSessionRow(r);
      const cashAmt = Number(r.cash_paid || 0);
      const upiAmt = Number(r.upi_paid || 0);
      const collectedAmt = cashAmt + upiAmt;
      const startDay = toClubDateStr(String(r.started_at));
      const payTimestamp = String(r.ended_at || r.started_at);
      const payDay = toClubDateStr(payTimestamp);

      if (startDay >= startDate && startDay <= endDate) {
        sessionsMap.set(sess.id, sess);
      }

      if (collectedAmt > 0 && payDay >= startDate && payDay <= endDate) {
        const dayRow = ensureDay(payDay);
        dayRow.revenue += collectedAmt;
        dayRow.cashRevenue += cashAmt;
        dayRow.digitalRevenue += upiAmt;
        dayRow.transactionCount += 1;

        totalRevenue += collectedAmt;
        cashCollected += cashAmt;
        digitalCollected += upiAmt;
        collectedBySessionId.set(sess.id, collectedAmt);

        const legCat = sess.table_kind || "Snooker";
        if (!categoryBreakdown[legCat]) {
          categoryBreakdown[legCat] = { count: 0, billed: 0, collected: 0 };
        }
        categoryBreakdown[legCat].collected += collectedAmt;

        transactions.push({
          id: `legacy_${sess.id}`,
          session_id: sess.id,
          transaction_type: sess.table_kind === "Cafe" ? "cafe" : "settlement",
          amount: collectedAmt,
          cash_amount: cashAmt,
          upi_amount: upiAmt,
          payment_method: String(r.payment_method || (cashAmt > 0 && upiAmt > 0 ? "split" : upiAmt > 0 ? "upi" : "cash")),
          upi_reference: sess.upi_reference,
          notes: sess.loser_name ? `Frame payer: ${sess.loser_name}` : undefined,
          recorded_by: sess.created_by || "manager",
          recorded_at: payTimestamp,
          table_name: sess.table,
          table_kind: sess.table_kind,
          game_type: sess.game_type,
          customer_name: sess.player,
          loser_name: sess.loser_name,
          customer_phone: sess.phone,
          session_total: sess.amount,
          is_legacy_derived: true,
        });
      }
    }

    for (const r of trackedSessRes.rows as any[]) {
      const sess = mapSessionRow(r);
      const startDay = toClubDateStr(String(r.started_at));
      if (startDay >= startDate && startDay <= endDate) {
        sessionsMap.set(sess.id, sess);
      }
    }

    const sessions = Array.from(sessionsMap.values()).sort(
      (a, b) => parseDbTimestamp(b.started_at).getTime() - parseDbTimestamp(a.started_at).getTime()
    );

    let totalBilled = 0;
    let pendingUdharInRange = 0;

    for (const s of sessions) {
      const startDay = toClubDateStr(s.started_at);
      const dayRow = ensureDay(startDay);
      dayRow.bookingsCount += 1;

      totalBilled += s.amount || 0;
      const sessPaid = (s.cash_paid || 0) + (s.upi_paid || 0);
      if (s.status === "completed" && !s.paid && s.amount > 0) {
        const rem = s.udhar_amount != null && s.udhar_amount > 0 ? s.udhar_amount : Math.max(0, s.amount - sessPaid);
        pendingUdharInRange += rem;
      }

      const k = s.table_kind || "Snooker";
      if (!categoryBreakdown[k]) {
        categoryBreakdown[k] = { count: 0, billed: 0, collected: 0 };
      }
      categoryBreakdown[k].count += 1;
      categoryBreakdown[k].billed += s.amount || 0;
    }

    // C. Process expenses in range (calendar-day in Asia/Kolkata)
    const expenses: Expense[] = [];
    let totalExpenses = 0;
    for (const r of expRes.rows as any[]) {
      const expDate = toClubDateStr(String(r.expense_date || r.created_at || ""));
      if (!expDate || expDate < startDate || expDate > endDate) continue;
      const amt = Number(r.amount || 0);
      totalExpenses += amt;

      const dayRow = ensureDay(expDate);
      dayRow.expenses += amt;
      dayRow.expenseCount += 1;

      expenses.push({
        id: String(r.id),
        title: String(r.title),
        category: r.category as Expense["category"],
        amount: amt,
        expense_date: expDate,
        payment_method: r.payment_method as Expense["payment_method"],
        paid_to: String(r.paid_to),
        notes: r.notes ? String(r.notes) : undefined,
        receipt_url: r.receipt_url ? String(r.receipt_url) : undefined,
        created_by: String(r.created_by || "owner"),
        created_at: r.created_at ? String(r.created_at) : undefined,
      });
    }

    // Compute Daily Net Profit and sort newest date first
    const dailyBreakdown = Array.from(dailyMap.values())
      .map((d) => ({
        ...d,
        netProfit: d.revenue - d.expenses,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    transactions.sort(
      (a, b) => parseDbTimestamp(b.recorded_at).getTime() - parseDbTimestamp(a.recorded_at).getTime()
    );

    return {
      startDate,
      endDate,
      timezone: CLUB_TIMEZONE,
      totalRevenue,
      cashCollected,
      digitalCollected,
      totalRefunds,
      totalExpenses,
      netProfit: totalRevenue - totalExpenses,
      totalBilled,
      pendingUdharInRange,
      bookingsCount: sessions.length,
      transactionCount: transactions.length,
      dailyBreakdown,
      categoryBreakdown,
      transactions,
      expenses,
      sessions,
    };
  } catch (err) {
    console.error("Failed to generate financial report:", err);
    return empty;
  }
}

