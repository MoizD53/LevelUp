export const CLUB_TIMEZONE =
  process.env.NEXT_PUBLIC_APP_TIMEZONE || "Asia/Kolkata";

export type ReportDatePreset =
  | "today"
  | "yesterday"
  | "last7"
  | "last30"
  | "this_month"
  | "prev_month"
  | "custom";

const dateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: CLUB_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const dateTimePartsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: CLUB_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

/**
 * Financial business-day cutoff hour in Asia/Kolkata:
 * - 00:00:00 to 02:59:59.999 IST -> previous calendar day (completes prior 8:00 AM shift)
 * - 03:00:00 to 07:59:59.999 IST -> same calendar date
 * - 08:00:00 to 23:59:59.999 IST -> same calendar date
 */
export const CLUB_BUSINESS_DAY_CUTOFF_HOUR = 3;

/**
 * Parses database timestamps safely:
 * - "YYYY-MM-DD" stays as-is (calendar date in Asia/Kolkata)
 * - "YYYY-MM-DD HH:MM:SS" or "YYYY-MM-DD HH:MM:SS.sss" (SQLite UTC) is parsed as UTC
 * - Full ISO strings are parsed directly
 */
export function parseDbTimestamp(input: string | Date): Date {
  if (input instanceof Date) return input;
  const trimmed = String(input || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(`${trimmed}T00:00:00+05:30`);
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    return new Date(trimmed.replace(" ", "T") + "Z");
  }
  return new Date(trimmed);
}

/**
 * Returns exact UTC ISO boundaries for an inclusive Asia/Kolkata calendar-day range
 * (00:00:00.000 IST on startDate through 23:59:59.999 IST on endDate).
 */
export function getClubDayBoundsUtc(startDate: string, endDate: string): {
  startUtcIso: string;
  endUtcIso: string;
} {
  const start = new Date(`${startDate}T00:00:00.000+05:30`);
  const end = new Date(`${endDate}T23:59:59.999+05:30`);
  return {
    startUtcIso: isNaN(start.getTime()) ? "" : start.toISOString(),
    endUtcIso: isNaN(end.getTime()) ? "" : end.toISOString(),
  };
}

/**
 * Converts a timestamp or Date to YYYY-MM-DD calendar date in Asia/Kolkata.
 */
export function toClubDateStr(input: string | Date): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const d = parseDbTimestamp(trimmed);
    if (isNaN(d.getTime())) return trimmed.slice(0, 10);
    return dateFormatter.format(d);
  }
  if (isNaN(input.getTime())) return "";
  return dateFormatter.format(input);
}

/**
 * Converts a timestamp or Date to the financial business-day YYYY-MM-DD in Asia/Kolkata:
 * - 00:00:00 to 02:59:59.999 IST belongs to the previous calendar day
 * - 03:00:00 to 23:59:59.999 IST belongs to the same calendar day
 * - Plain "YYYY-MM-DD" strings remain as-is.
 */
export function toClubBusinessDateStr(input: string | Date): string {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const d = parseDbTimestamp(trimmed);
    if (isNaN(d.getTime())) return trimmed.slice(0, 10);
    input = d;
  }
  if (isNaN(input.getTime())) return "";

  const parts = dateTimePartsFormatter.formatToParts(input);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const calendarStr = `${year}-${month}-${day}`;

  if (hour < CLUB_BUSINESS_DAY_CUTOFF_HOUR) {
    return addDaysToDateStr(calendarStr, -1);
  }
  return calendarStr;
}

/**
 * Adds `days` calendar days to a YYYY-MM-DD date string without timezone drift.
 */
export function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days));
  return utc.toISOString().slice(0, 10);
}

export function getClubTodayStr(): string {
  return dateFormatter.format(new Date());
}

export function getClubBusinessTodayStr(): string {
  return toClubBusinessDateStr(new Date());
}

export function getClubYesterdayStr(): string {
  return addDaysToDateStr(getClubTodayStr(), -1);
}

export function getClubBusinessYesterdayStr(): string {
  return addDaysToDateStr(getClubBusinessTodayStr(), -1);
}

export function getPresetDateRange(preset: Exclude<ReportDatePreset, "custom">): {
  startDate: string;
  endDate: string;
} {
  const today = getClubBusinessTodayStr();
  const [y, m] = today.split("-").map(Number);

  switch (preset) {
    case "today":
      return { startDate: today, endDate: today };
    case "yesterday": {
      const yest = addDaysToDateStr(today, -1);
      return { startDate: yest, endDate: yest };
    }
    case "last7":
      return { startDate: addDaysToDateStr(today, -6), endDate: today };
    case "last30":
      return { startDate: addDaysToDateStr(today, -29), endDate: today };
    case "this_month": {
      const firstDay = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
      return { startDate: firstDay, endDate: today };
    }
    case "prev_month": {
      const firstOfPrev = new Date(Date.UTC(y, m - 2, 1));
      const lastOfPrev = new Date(Date.UTC(y, m - 1, 0));
      return {
        startDate: firstOfPrev.toISOString().slice(0, 10),
        endDate: lastOfPrev.toISOString().slice(0, 10),
      };
    }
  }
}

export function formatClubDateTime(input: string | Date): string {
  const d = parseDbTimestamp(input);
  if (isNaN(d.getTime())) return String(input);
  return d.toLocaleString("en-IN", {
    timeZone: CLUB_TIMEZONE,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatClubTime(input: string | Date): string {
  const d = parseDbTimestamp(input);
  if (isNaN(d.getTime())) return String(input);
  return d.toLocaleTimeString("en-IN", {
    timeZone: CLUB_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatClubDate(input: string | Date): string {
  const d = parseDbTimestamp(input);
  if (isNaN(d.getTime())) return String(input);
  return d.toLocaleDateString("en-IN", {
    timeZone: CLUB_TIMEZONE,
    month: "short",
    day: "numeric",
  });
}

/**
 * Generates an inclusive list of YYYY-MM-DD strings between startDate and endDate.
 */
export function enumerateDateRange(startDate: string, endDate: string, maxDays: number = 93): string[] {
  if (!startDate || !endDate || startDate > endDate) return [];
  const dates: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate && dates.length < maxDays) {
    dates.push(cursor);
    cursor = addDaysToDateStr(cursor, 1);
  }
  return dates;
}
