/* How billing's templates write money, days and statuses. */

const formatters = new Map<string, Intl.NumberFormat>();

/** An amount of whole cents in its currency, such as "$50.00". */
export function money(cents: number, currency: string = "usd"): string {
  const code = (currency || "usd").toUpperCase();
  let formatter = formatters.get(code);

  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", { style: "currency", currency: code });
    formatters.set(code, formatter);
  }

  return formatter.format(cents / 100);
}

/* A time is shown as its UTC day, so the server and the browser write the
   same text wherever they are. */
const MEDIUM_DAY: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeZone: "UTC" };

/** The day of a time, such as "Dec 14, 2026", or "" for none. */
export function day(at: Date | string | null): string {
  if (!at) {
    return "";
  }

  return new Date(at).toLocaleDateString("en-US", MEDIUM_DAY);
}

const MONTH: Intl.DateTimeFormatOptions = { month: "short", year: "numeric", timeZone: "UTC" };

/** A month such as "2026-12" as "Dec 2026". */
export function monthName(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", MONTH);
}

/** A status such as "past_due" as "Past due". */
export function statusName(status: string): string {
  const words = status.replace(/_/g, " ");

  return words.charAt(0).toUpperCase() + words.slice(1);
}

export type StatusLook = "success" | "warning" | "danger" | "neutral";

/** The badge look of a payment, subscription or payout status. */
export function statusLook(status: string): StatusLook {
  switch (status) {
    case "succeeded":
    case "active":
    case "paid":
      return "success";

    case "trialing":
    case "past_due":
    case "partially_refunded":
    case "pending":
    case "in_transit":
      return "warning";

    case "refunded":
    case "failed":
    case "unpaid":
      return "danger";

    default:
      return "neutral";
  }
}

/** How often a price is charged, such as "per month", or "once". */
export function intervalName(interval: string | null): string {
  if (!interval) {
    return "once";
  }

  return `per ${interval}`;
}
