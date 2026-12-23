import { ForbiddenError } from "@elements/app";
import {
  BillingAction,
  Payment,
  Payout,
  PayoutChange,
  PlanChange,
  Price,
  Product,
  Refund,
  Subscription,
} from "./models";

/**
 * Plain values from the app's config.jsoc, passed as `config.billing`.
 */
export interface BillingOptions {
  /** The path the app routes the overview page at. Links in the pages start with it. */
  path?: string;

  /** The currency of a price or a payment recorded without one: its ISO 4217 code in capitals. */
  currency?: string;
}

/**
 * Functions the app passes to billing. A name starting with `on` is an
 * event billing reports. Billing calls it inside the `db.tx()` that writes
 * the row, so what the hook writes commits with the row, and a hook that
 * throws rolls the row back. A plain verb is a function the app supplies.
 */
export interface BillingHooks {
  /** A payment was recorded for the first time, with its fee and net set. */
  onPaid?: (payment: Payment) => void | Promise<void>;

  /** A refund was recorded for the first time. payment is the one refunded. */
  onRefunded?: (refund: Refund, payment: Payment) => void | Promise<void>;

  /** A payout to the bank was recorded for the first time. */
  onPayout?: (payout: Payout) => void | Promise<void>;

  /**
   * The status of a recorded payout changed, such as a payout in transit
   * that the bank refused. It is given the payout as it is now and the
   * status it had. This is where an app reverses what it posted for a
   * payout that failed.
   */
  onPayoutChanged?: (change: PayoutChange) => void | Promise<void>;

  /** A subscription was added, or its status, price or dates changed. */
  onSubscriptionChanged?: (subscription: Subscription) => void | Promise<void>;

  /**
   * The plan of one of the app's users changed: it started, its price,
   * quantity, status or dates changed, the user asked to cancel, or it
   * stopped running. It is called when a write to a subscription or a
   * customer changes the answer of `currentPlan(userId)`, with the answer
   * before and the answer now. This is where an app delivers what it sells.
   * A change to a product's name or to a price's row is not reported.
   */
  onPlanChanged?: (change: PlanChange) => unknown;

  /**
   * A product was added or changed on the products page. A vendor package
   * supplies it to make the product at the vendor, or bring it up to date
   * there.
   */
  onProductSaved?: (product: Product) => unknown;

  /**
   * A price was added, archived or restored on the products page. A vendor
   * package supplies it.
   */
  onPriceSaved?: (price: Price) => unknown;

  /**
   * The address of a product's page at the vendor, or null when the vendor
   * does not have the product. The products page links to it. A vendor
   * package supplies it.
   */
  productUrl?: (product: Product) => string | null | Promise<string | null>;

  /** The address of a price's page at the vendor, or null. */
  priceUrl?: (price: Price) => string | null | Promise<string | null>;

  /**
   * Decides whether the current session may take an action in billing. It
   * is given the action and returns true to allow it. Billing refuses the
   * action when the hook returns anything else, returns nothing or throws,
   * and when no `authorize` was passed. Every page's load function calls it
   * first with `BillingAction.Read`, the functions that change products and
   * prices call it with `BillingAction.ManageCatalog`, and a vendor
   * package's import calls it with `BillingAction.Import`.
   */
  authorize?: (action: BillingAction) => boolean | Promise<boolean>;
}

const DEFAULTS: Required<BillingOptions> = {
  path: "/billing",
  currency: "USD",
};

let options: Required<BillingOptions> = DEFAULTS;

let hooks: BillingHooks = {};

/**
 * Sets billing's options and hooks. Call it in the app's setup/packages.ts, which the web
 * server, the job worker and tests all run.
 *
 * @server
 */
export function configure(opts?: BillingOptions, fns?: BillingHooks): void {
  options = { ...DEFAULTS, ...opts };
  hooks = { ...fns };
}

/** @server */
export function billingOptions(): Required<BillingOptions> {
  return options;
}

/** @server */
export function billingHooks(): BillingHooks {
  return hooks;
}

/*
 * A hook the app passes can query the database, and the build then makes it
 * async. Such a hook is called through a function with a `@redirect` build
 * tag that names its async version, so the build awaits the call here and
 * in every caller, and the callers stay written as plain calls.
 */

/**
 * Throws unless the app's `authorize` hook returns true for the action.
 * The hook's answer is waited for, so a hook that reads the user's roles
 * from the database refuses before anything is loaded or written. A hook
 * that returns false, another value or nothing is refused with a
 * ForbiddenError, and so is an app that passed no hook. An error the hook
 * throws is thrown on unchanged, so a hook that throws an AuthError sends a
 * signed-out person to sign in.
 *
 * @server
 * @redirect to=authorizeAsync
 */
export function authorize(action: BillingAction): void {
  throw new Error("@elements/billing: authorize() is called through authorizeAsync().");
}

/** @server */
export async function authorizeAsync(action: BillingAction): Promise<void> {
  if (!hooks.authorize) {
    throw new ForbiddenError("@elements/billing: pass an authorize function to billing.configure() to allow access.");
  }

  if ((await hooks.authorize(action)) !== true) {
    throw new ForbiddenError();
  }
}

/**
 * The address of a product's page at the vendor from the app's `productUrl`
 * hook, or null when no hook was passed.
 *
 * @server
 * @redirect to=productUrlAsync
 */
export function productUrl(product: Product): string | null {
  throw new Error("@elements/billing: productUrl() is called through productUrlAsync().");
}

/** @server */
export async function productUrlAsync(product: Product): Promise<string | null> {
  if (!hooks.productUrl) {
    return null;
  }

  return await hooks.productUrl(product);
}

/**
 * The address of a price's page at the vendor from the app's `priceUrl`
 * hook, or null when no hook was passed.
 *
 * @server
 * @redirect to=priceUrlAsync
 */
export function priceUrl(price: Price): string | null {
  throw new Error("@elements/billing: priceUrl() is called through priceUrlAsync().");
}

/** @server */
export async function priceUrlAsync(price: Price): Promise<string | null> {
  if (!hooks.priceUrl) {
    return null;
  }

  return await hooks.priceUrl(price);
}

/**
 * Calls the app's `onPlanChanged` hook, when one was passed.
 *
 * @server
 * @redirect to=reportPlanChangedAsync
 */
export function reportPlanChanged(change: PlanChange): void {
  throw new Error("@elements/billing: reportPlanChanged() is called through reportPlanChangedAsync().");
}

/** @server */
export async function reportPlanChangedAsync(change: PlanChange): Promise<void> {
  if (hooks.onPlanChanged) {
    await hooks.onPlanChanged(change);
  }
}

/**
 * Calls the app's `onProductSaved` hook, when one was passed.
 *
 * @server
 * @redirect to=reportProductSavedAsync
 */
export function reportProductSaved(product: Product): void {
  throw new Error("@elements/billing: reportProductSaved() is called through reportProductSavedAsync().");
}

/** @server */
export async function reportProductSavedAsync(product: Product): Promise<void> {
  if (hooks.onProductSaved) {
    await hooks.onProductSaved(product);
  }
}

/**
 * Calls the app's `onPriceSaved` hook, when one was passed.
 *
 * @server
 * @redirect to=reportPriceSavedAsync
 */
export function reportPriceSaved(price: Price): void {
  throw new Error("@elements/billing: reportPriceSaved() is called through reportPriceSavedAsync().");
}

/** @server */
export async function reportPriceSavedAsync(price: Price): Promise<void> {
  if (hooks.onPriceSaved) {
    await hooks.onPriceSaved(price);
  }
}
