import { NotFoundError, Request, Response } from "@elements/app";
import { authorize, currentUser, vendorManage } from "../../configure";
import { VENDOR_NOTE } from "../../format";
import { BillingAction, Plan, PlanForSale, isOwnRecord } from "../../models";
import { queryValue } from "../../query";
import { findPlanForSale, listPlans, planOf, quantityOf, trialDaysFor } from "../../services";
import { testCheckoutOpen } from "../../test-checkout";

/**
 * What the subscribe page shows: the price a person chose, and what they
 * confirm. title is the page's title, for the app's <title>. signedIn is
 * whether the app's `currentUserId` hook named a user. plan is the price
 * that was chosen, and other is the same product's price for the other
 * interval, or null. quantity is how many the query asked for. With none
 * in the query it is the quantity of the plan the user has, so a switch
 * keeps their seats, and 1 for a person with no plan.
 * current is the plan the user has, or null: with one the page switches
 * plans and starts no checkout. vendorBilled is whether a vendor bills that
 * plan, which is then changed at the vendor.
 *
 * quantityLabel is null from load, and the page then sells one of the
 * price. An app that sells a price by the seat sets it on what load
 * returns, to the name of what is counted with a capital, such as "Seats",
 * and the page asks how many.
 */
export interface SubscribeData {
  title: string;
  signedIn: boolean;
  plan: PlanForSale;
  other: PlanForSale | null;
  quantity: number;
  quantityLabel: string | null;
  current: Plan | null;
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
   * Whether the user switches a plan no vendor bills: true while the test
   * checkout is open. The page draws its Switch plan button only then.
   * Anywhere else staff make the change.
   */
  canSwitch: boolean;

  /**
   * The days of trial the subscription starts with, or null: for a product
   * with no trial, for a user who has had a trial of it, and for a user who
   * has a plan and switches.
   */
  trialDays: number | null;

  /** The words of the link back to `links.plans`. "Plans" from load. */
  backText: string;

  /**
   * What one of the price is, in the singular, such as "seat". null from
   * load. With it the page writes "a seat, each month" after the price.
   */
  unit: string | null;
}

/**
 * The links of the subscribe page, which the app's wrapper template passes
 * as `links`. plans is the plans page, or null for an app that does not
 * route it. signIn is where a visitor signs in, built by the app so that it
 * leads back to this page for the price and the quantity. testCheckout is
 * where the app routes billing's test checkout page for a price and a
 * quantity. subscription is the subscription page, where a person lands
 * after switching plans. subscribe is this page for another price.
 */
export interface SubscribeLinks {
  plans: string | null;
  subscribe: (priceId: string, quantity: number) => string;
  signIn: (priceId: string, quantity: number) => string;
  testCheckout: (priceId: string, quantity: number) => string;
  subscription: string;
}

/**
 * Loads the subscribe page for the price whose id is `req.params.id`, so
 * the app's route for it has an `:id` segment, and for the `quantity` of
 * the query. It throws a NotFoundError for a price that is not sold. A
 * visitor who is not signed in is shown the price and a button that leads
 * to sign in, so the `authorize` hook is asked only for a signed-in user,
 * with `BillingAction.ManageOwnSubscription`. It has a route's signature,
 * so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): SubscribeData {
  const userId = currentUser();

  if (userId !== null) {
    authorize(BillingAction.ManageOwnSubscription, { userId });
  }

  const plan = findPlanForSale(String(req.params?.id ?? ""));

  if (!plan) {
    throw new NotFoundError();
  }

  const current = userId === null ? null : planOf(userId);

  const other = listPlans().find((each) => {
    return each.productId === plan.productId && each.interval !== plan.interval;
  });

  const vendorBilled = current !== null && !isOwnRecord(current.vendor);
  const asked = queryValue(req, "quantity");

  return {
    title: current ? "Switch Plan" : "Subscribe",
    signedIn: userId !== null,
    plan,
    other: other ?? null,
    quantity: asked === "" && current !== null ? current.quantity : quantityOf(asked),
    quantityLabel: null,
    current,
    vendorBilled,
    canManage: vendorBilled && userId !== null && vendorManage(userId) !== null,
    vendorNote: VENDOR_NOTE,
    canSwitch: testCheckoutOpen(),
    trialDays: current === null ? trialDaysFor(userId, plan) : null,
    backText: "Plans",
    unit: null,
  };
}
