export type TableKind = "Royal" | "Snooker" | "Pool";
export type TableStatus = "available" | "playing" | "paused" | "maintenance";
export type UserRole = "staff" | "owner";
export type CuesportGameType = "Standard" | "RD" | "Shuffle";
export type SnookerGameType = CuesportGameType;
export type PricingCategory =
  | "Royal"
  | "Royal_RD"
  | "Royal_Shuffle"
  | "Snooker"
  | "Snooker_RD"
  | "Snooker_Shuffle"
  | "Pool"
  | string;

export interface ClubTable {
  id: string;
  number: number;
  name: string;
  kind: TableKind;
  status: TableStatus;
  hourly_rate: number;
  min_fee?: number;
  player?: string;
  phone?: string;
  player_count?: number;
  game_type?: CuesportGameType | string;
  session_started_at?: string;
  elapsed?: string;
  bill?: number;
  table_amount?: number;
  cash_paid?: number;
  upi_paid?: number;
  udhar_amount?: number;
  notes?: string;
  items_count?: number;
  scheduled_end_at?: string;
  duration_choice?: "30m" | "1h";
  current_session_id?: string;
  remaining_seconds?: number;
  is_time_up?: boolean;
}

export interface TablePricing {
  id: string;
  category: PricingCategory;
  rate_30m: number;
  rate_60m: number;
  slot1_mins?: number;
  slot2_mins?: number;
  updated_by?: string;
  updated_at?: string;
}

export interface Product {
  id: string;
  name: string;
  category: "Drinks" | "Snacks" | "Other";
  price: number;
  cost_price?: number;
  active: boolean;
  stock_count?: number;
}

export interface SessionItem {
  id: string;
  session_id?: string;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  added_at?: string;
}

export interface SessionRow {
  id: string;
  table_id: string;
  table: string;
  table_kind?: TableKind | "Cafe" | string;
  game_type?: SnookerGameType | string;
  player: string;
  phone?: string;
  player_count?: number;
  loser_name?: string;
  extra_player_fee?: number;
  notes?: string;
  hourly_rate: number;
  rate_snapshot?: number;
  started_at: string;
  ended_at?: string;
  duration: string;
  duration_minutes?: number;
  table_amount: number;
  items_amount: number;
  discount_amount: number;
  discount_reason?: string;
  amount: number;
  paid: boolean;
  payment_status?: "Unpaid" | "Partially Paid" | "Paid";
  payment_method?: "cash" | "upi" | "card" | "split" | "udhar";
  created_by?: string;
  items?: SessionItem[];
  status?: "active" | "paused" | "completed" | "voided";
  scheduled_end_at?: string;
  duration_choice?: "30m" | "1h";
  extension_count?: number;
  extension_amount?: number;
  cash_paid?: number;
  upi_paid?: number;
  udhar_amount?: number;
  upi_reference?: string;
}

export type ExpenseCategory =
  | "Staff Salaries"
  | "Table Maintenance & Repairs"
  | "Electricity Bill"
  | "Wi-Fi & Internet"
  | "Rent"
  | "Cleaning & Housekeeping"
  | "Equipment & Accessories"
  | "Water & Refreshments"
  | "Marketing"
  | "Other";

export interface Expense {
  id: string;
  title: string;
  category: ExpenseCategory;
  amount: number;
  expense_date: string; // YYYY-MM-DD
  payment_method: "cash" | "upi" | "bank_transfer" | "card";
  paid_to: string;
  notes?: string;
  receipt_url?: string;
  created_by: string;
  created_at?: string;
  updated_at?: string;
}

export interface BusinessKPIs {
  todayCustomers: number;
  yesterdayCustomers: number;
  todayCollection: number;
  yesterdayCollection: number;
  cashCollection: number;
  digitalCollection: number;
  todayExpenses: number;
  yesterdayExpenses: number;
  netCollection: number;
  yesterdayNetCollection: number;
  totalRevenueBilled: number;
}

export interface CategoryTableUsage {
  kind: TableKind;
  sessionsToday: number;
  uniqueCustomers: number;
  totalBilled: number;
  amountCollected: number;
  totalOccupiedMinutes: number;
  tablesOccupied: number;
  totalTables: number;
}

export interface Metric {
  label: string;
  value: string;
  delta?: string;
  hint?: string;
}

export interface FloorNotification {
  id: string;
  title: string;
  body: string;
  table_id?: string;
  table_name?: string;
  type: "session_start" | "session_pause" | "session_end" | "item_added" | "rate_changed" | "warning";
  timestamp: number;
  read: boolean;
}

export interface StaffStats {
  managerName: string;
  entriesToday: number;
  sessionsStarted: number;
  sessionsCompleted: number;
  collectionsRecorded: number;
  outstandingPayments: number;
}

export interface UdharDebtor {
  customerName: string;
  customerPhone?: string;
  totalUdhar: number;
  lastDate: string;
  sessionCount: number;
  sessions: {
    sessionId: string;
    table: string;
    tableKind?: TableKind | "Cafe" | string;
    gameType?: string;
    startedAt: string;
    amount: number;
    udharAmount: number;
    notes?: string;
  }[];
}

export interface ClubSettings {
  id: string;
  opening_time: string; // HH:MM (24h)
  closing_time: string; // HH:MM (24h), supports overnight if closing_time < opening_time
  allow_overnight: boolean;
  timezone: string;
  updated_by?: string;
  updated_at?: string;
}

export type PaymentTransactionType =
  | "advance"
  | "settlement"
  | "udhar_collection"
  | "cafe"
  | "refund"
  | "void";

export interface PaymentTransaction {
  id: string;
  session_id: string;
  transaction_type: PaymentTransactionType;
  amount: number;
  cash_amount: number;
  upi_amount: number;
  payment_method: string;
  upi_reference?: string;
  notes?: string;
  recorded_by: string;
  recorded_at: string;
  // Joined session metadata for reporting
  table_name?: string;
  table_kind?: string;
  game_type?: string;
  customer_name?: string;
  loser_name?: string;
  customer_phone?: string;
  session_total?: number;
  is_legacy_derived?: boolean;
}

export interface DailyFinancialSummary {
  date: string; // YYYY-MM-DD in club timezone
  revenue: number;
  cashRevenue: number;
  digitalRevenue: number;
  refunds: number;
  expenses: number;
  netProfit: number;
  bookingsCount: number;
  transactionCount: number;
  expenseCount: number;
}

export interface FinancialReportResult {
  startDate: string;
  endDate: string;
  timezone: string;
  totalRevenue: number;
  cashCollected: number;
  digitalCollected: number;
  totalRefunds: number;
  totalExpenses: number;
  netProfit: number;
  totalBilled: number;
  pendingUdharInRange: number;
  bookingsCount: number;
  transactionCount: number;
  dailyBreakdown: DailyFinancialSummary[];
  categoryBreakdown: Record<string, { count: number; billed: number; collected: number }>;
  transactions: PaymentTransaction[];
  expenses: Expense[];
  sessions: SessionRow[];
}

export interface OwnerNotificationRecord {
  id: string;
  session_id: string;
  event_type: "session_start" | string;
  title: string;
  body: string;
  table_id?: string;
  table_name?: string;
  game_type?: string;
  player_name?: string;
  started_at?: string;
  created_by?: string;
  is_read: boolean;
  read_at?: string;
  created_at: string;
}
