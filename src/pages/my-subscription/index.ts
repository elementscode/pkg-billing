import { Request, Response } from "@elements/app";
import { authorizeOwn, vendorManage } from "../../configure";
import { VENDOR_NOTE } from "../../format";
import { ActivityKind, CustomerActivity, PaymentState, Plan, isOwnRecord } from "../../models";
import { customerFor, listCustomerActivity, planOf } from "../../services";
import { testCheckoutOpen } from "../../test-checkout";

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

  /**
   * Whether the `manageUrl` hook has an address for the user, asked when
   * the page loads. The page draws the Manage billing button only then.
   */
  canManage: boolean;

  /**
   * What the page says about a plan a vendor bills. An app's route sets
   * other words, such as who to write to, or "" for no line.
   */
  vendorNote: string;

  /**
   * Whether the user switches or resumes a plan no vendor bills: true while
   * the test checkout is open. The page draws its Switch plan and Resume
   * subscription buttons only then. Anywhere else staff make the change.
   */
  canSwitch: boolean;
  quantityLabel: string | null;

  /**
   * What one of the price is, in the singular, such as "seat". null from
   * load. With it the page writes "a seat, each month" after the price.
   */
  unit: string | null;
  payments: OwnPayment[];
}

/**
 * One payment or refund as the page shows it to the customer who paid: the
 * day, what it was for, what became of it and the amount, which is negative
 * for a refund. It has only what the page draws. The fee the vendor kept
 * from the company, the net and the vendor's id are the company's own and
 * are not sent to a customer's browser.
 */
export interface OwnPayment {
  kind: ActivityKind;
  occurredAt: Date;
  description: string | null;
  state: PaymentState | null;
  grossCents: number;
  currency: string;
}

/* The members of a payment or refund that the customer's page draws. */
function ownPayment(activity: CustomerActivity): OwnPayment {
  return {
    kind: activity.kind,
    occurredAt: activity.occurredAt,
    description: activity.description,
    state: activity.state,
    grossCents: activity.grossCents,
    currency: activity.currency,
  };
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

  const vendorBilled = plan !== null && !isOwnRecord(plan.vendor);

  return {
    title: "Subscription",
    plan,
    vendorBilled,
    canManage: vendorBilled && vendorManage(userId) !== null,
    vendorNote: VENDOR_NOTE,
    canSwitch: testCheckoutOpen(),
    quantityLabel: null,
    unit: null,
    payments: customer ? listCustomerActivity(customer.id, PAYMENTS_SHOWN).map(ownPayment) : [],
  };
}
