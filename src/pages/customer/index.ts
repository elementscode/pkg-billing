import { NotFoundError, Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import {
  ActivityKind,
  BillingAction,
  Customer,
  CustomerActivity,
  CustomerLifetime,
  SubscriptionWithDetails,
} from "../../models";
import { customerSince, findCustomer, listCustomerActivity, listSubscriptions } from "../../services";

/**
 * What the customer page shows: one customer, when they began, their
 * subscriptions, every payment and refund the newest first, and what they
 * have paid in all. title is the page's title, for the app's <title>.
 */
export interface CustomerData {
  title: string;
  currency: string;
  customer: Customer;
  since: Date;
  subscriptions: SubscriptionWithDetails[];
  activity: CustomerActivity[];
  lifetime: CustomerLifetime;
}

/**
 * The links of the customer page, which the app's wrapper template passes
 * as `links`. customers is the address the app routes the customers page
 * at, or null for an app that does not route it: the page then has no link
 * back.
 */
export interface CustomerLinks {
  customers: string | null;
}

/* The shape of a row id. Any other text in the path names no customer, and
   is refused here so it never reaches the database as a malformed id. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Adds up a customer's payments and refunds. A refund's gross is negative. */
export function lifetimeOf(activity: CustomerActivity[]): CustomerLifetime {
  let paidCents = 0;
  let refundedCents = 0;

  for (const each of activity) {
    if (each.kind === ActivityKind.Payment) {
      paidCents += each.grossCents;
    } else {
      refundedCents -= each.grossCents;
    }
  }

  return { paidCents, refundedCents, keptCents: paidCents - refundedCents };
}

/**
 * Loads the customer page for the customer whose id is `req.params.id`, so
 * the app's route for it has an `:id` segment. It throws a NotFoundError when no
 * customer has the id. It has a route's signature, so an app's route passes
 * its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): CustomerData {
  authorize(BillingAction.Read);

  const id = String(req.params?.id ?? "");

  if (!ID.test(id)) {
    throw new NotFoundError("No customer has that id.");
  }

  const customer = findCustomer(id);
  const activity = listCustomerActivity(id);

  return {
    title: customer.name || customer.email || "Customer",
    currency: activity[0]?.currency ?? billingOptions().currency,
    customer,
    since: customerSince(id),
    subscriptions: listSubscriptions(id),
    activity,
    lifetime: lifetimeOf(activity),
  };
}
