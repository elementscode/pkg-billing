import { ForbiddenError } from "@elements/app";
import {
  BillingAction,
  CheckoutRequest,
  Payment,
  Payout,
  PlanChange,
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

  /** A subscription was added, or its status, price or dates changed. */
  onSubscriptionChanged?: (subscription: Subscription) => void | Promise<void>;

  /**
   * The plan of one of the app's users changed: it started, its price,
   * quantity, status or dates changed, the user asked to cancel, or it
   * stopped running. It is called when the answer of `currentPlan(userId)`
   * changes, with the answer before and the answer now. This is where an
   * app delivers what it sells.
   */
  onPlanChanged?: (change: PlanChange) => unknown;

  /**
   * Decides whether the current session may take an action in billing. It
   * is given the action and throws to refuse. Every page's load function
   * calls it first with `BillingAction.Read`, and a vendor
   * package's import calls it with `BillingAction.Import`. With no
   * `authorize` passed, they refuse.
   */
  authorize?: (action: BillingAction) => unknown;

  /**
   * Starts a checkout for a price and a customer and returns the URL to
   * send the buyer to. A vendor package supplies it, such as `checkout`
   * from @elements/billing-stripe.
   */
  checkout?: (request: CheckoutRequest) => Promise<string>;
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

/**
 * Throws unless the app's `authorize` hook allows the current session to
 * take the action.
 *
 * @server
 */
export function authorize(action: BillingAction): void {
  if (!hooks.authorize) {
    throw new ForbiddenError("@elements/billing: pass an authorize function to billing.configure() to allow access.");
  }

  hooks.authorize(action);
}

/*
 * A hook the app passes can query the database, and the build then makes it
 * async. Such a hook is called through a function with a `@redirect` build
 * tag that names its async version, so the build awaits the call here and
 * in every caller, and the callers stay written as plain calls.
 */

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
