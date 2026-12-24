import { Request, Response } from "@elements/app";
import { authorizeOwn } from "../../configure";
import { CustomerActivity, Plan, isOwnRecord } from "../../models";
import { customerFor, listCustomerActivity, planOf } from "../../services";

/** How many payments and refunds the page lists, the newest first. */
export const PAYMENTS_SHOWN = 12;

/**
 * What the subscription page shows a customer about their own plan. title
 * is the page's title, for the app's <title>. plan is the user's running
 * plan, or null with none. vendorBilled is whether a vendor bills it: the
 * page then has one button, which opens the vendor's page, and no cancel of
 * its own. payments is the user's newest payments and refunds.
 *
 * quantityLabel is null from load, and the page then shows a quantity only
 * when it is not 1. An app that sells by the seat sets it on what load
 * returns, such as "Seats".
 */
export interface MySubscriptionData {
  title: string;
  plan: Plan | null;
  vendorBilled: boolean;
  quantityLabel: string | null;
  payments: CustomerActivity[];
}

/**
 * The links of the subscription page, which the app's wrapper template
 * passes as `links`. plans is the plans page, where a person chooses a plan
 * or another plan, or null for an app that does not route it.
 */
export interface MySubscriptionLinks {
  plans: string | null;
}

/**
 * Loads the subscription page of the signed-in user. It calls the app's
 * `authorize` hook with `BillingAction.ManageOwnSubscription` first, and
 * throws an AuthError when nobody is signed in. The user comes from the
 * app's `currentUserId` hook, so the page shows no subscription but the
 * user's own. It has a route's signature, so an app's route passes its own
 * req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): MySubscriptionData {
  const userId = authorizeOwn();
  const plan = planOf(userId);
  const customer = customerFor(userId);

  return {
    title: "Subscription",
    plan,
    vendorBilled: plan !== null && !isOwnRecord(plan.vendor),
    quantityLabel: null,
    payments: customer ? listCustomerActivity(customer.id, PAYMENTS_SHOWN) : [],
  };
}
