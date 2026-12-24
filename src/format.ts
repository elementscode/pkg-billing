/* How billing's templates write money, days and statuses. */

import { PaymentState, PayoutStatus, PriceInterval, SubscriptionStatus } from "./models";

const formatters = new Map<string, Intl.NumberFormat>();

/** An amount of whole cents in its currency, such as "$50.00". */
export function money(cents: number, currency: string = "USD"): string {
  const code = currency || "USD";
  let formatter = formatters.get(code);

  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", { style: "currency", currency: code });
    formatters.set(code, formatter);
  }

  return formatter.format(cents / 100);
}

/**
 * What the subscribe and subscription pages say about a plan a vendor
 * bills, unless the app's route sets other words, such as who to write to.
 */
export const VENDOR_NOTE = "This plan is managed by the payment provider.";

const wholeFormatters =new Map<string, Intl.NumberFormat>();

/**
 * A price as a customer reads it, with no cents when it has none: "$99",
 * and "$99.50" for an amount with cents.
 */
export function price(cents: number, currency: string = "USD"): string {
  if (cents % 100 !== 0) {
    return money(cents, currency);
  }

  const code = currency || "USD";
  let formatter = wholeFormatters.get(code);

  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", { style: "currency", currency: code, maximumFractionDigits: 0 });
    wholeFormatters.set(code, formatter);
  }

  return formatter.format(cents / 100);
}

/**
 * What a price is for and how often it is charged, as the words after the
 * amount: "a month", and "a seat, each month" for a price sold by a unit
 * such as "seat".
 */
export function priceUnit(interval: PriceInterval | null, unit: string | null = null): string {
  if (!interval) {
    return unit ? `a ${unit}` : "once";
  }

  return unit ? `a ${unit}, each ${interval}` : `a ${interval}`;
}

/** A price with its unit: "$99 a month", "$299 a seat, each month". */
export function priced(cents: number, currency: string, interval: PriceInterval | null, unit: string | null = null): string {
  return `${price(cents, currency)} ${priceUnit(interval, unit)}`;
}

/** The length of a trial: "14 day trial". */
export function trialText(days: number): string {
  return `${days} day trial`;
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

/** Any status or state billing shows as a badge. */
export type AnyStatus = SubscriptionStatus | PaymentState | PayoutStatus;

/** A status such as "pastDue" as "Past due". */
export function statusName(status: AnyStatus): string {
  const words = status.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);

  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One choice of a status filter. */
export interface StatusOption {
  value: string;
  label: string;
}

/** The choices of a list page's status filter: every status, then each one by name. */
export function statusOptions(statuses: AnyStatus[]): StatusOption[] {
  const each = statuses.map((status) => ({ value: status as string, label: statusName(status) }));

  return [{ value: "", label: "Every status" }, ...each];
}

export type StatusLook ="success" | "warning" | "danger" | "neutral";

/** The badge look of a payment, subscription or payout status. */
export function statusLook(status: AnyStatus): StatusLook {
  switch (status) {
    case PaymentState.Succeeded:
    case SubscriptionStatus.Active:
    case PayoutStatus.Paid:
      return "success";

    case SubscriptionStatus.Trialing:
    case SubscriptionStatus.PastDue:
    case SubscriptionStatus.Incomplete:
    case PaymentState.PartiallyRefunded:
    case PayoutStatus.Pending:
    case PayoutStatus.InTransit:
      return "warning";

    case PaymentState.Refunded:
    case PayoutStatus.Failed:
    case SubscriptionStatus.Unpaid:
      return "danger";

    default:
      return "neutral";
  }
}

/** How often a price is charged, such as "per month", or "once". */
export function intervalName(interval: PriceInterval | null): string {
  if (!interval) {
    return "once";
  }

  return `per ${interval}`;
}

/** A count with its noun, such as "1 payment" or "1,894 payments". */
export function counted(total: number, one: string, many: string): string {
  return `${total.toLocaleString("en-US")} ${total === 1 ? one : many}`;
}

/**
 * The link to one page of a list: a query with the filter that is showing
 * and the page, such as `?q=ada&page=2`. It names no path, so the browser
 * keeps the address of the page it is on. A filter value of "" is left out.
 */
export function pageQuery(filter: Record<string, string>, page: number): string {
  const query = new URLSearchParams();

  for (const name of Object.keys(filter)) {
    if (filter[name] !== "") {
      query.set(name, filter[name]);
    }
  }

  query.set("page", String(page));

  return `?${query.toString()}`;
}
