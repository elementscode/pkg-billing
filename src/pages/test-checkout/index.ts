import { NotFoundError, Request, Response } from "@elements/app";
import { authorizeOwn } from "../../configure";
import { PlanForSale } from "../../models";
import { queryValue } from "../../query";
import { findPlanForSale, planOf, quantityOf } from "../../services";
import { testCheckoutOpen } from "../../test-checkout";

/**
 * What the test checkout page shows: the plan and the amount a person is
 * about to pay with no card. title is the page's title, for the app's
 * <title>. plan is the price that was chosen and quantity is how many.
 * totalCents is what Pay records as paid. subscribed is whether the user
 * already has a plan: the page then has no Pay button. quantityLabel and
 * unit are null from load, and an app that sells by the seat sets them as
 * it does on the subscribe page: "Seats" and "seat".
 */
export interface TestCheckoutData {
  title: string;
  plan: PlanForSale;
  quantity: number;
  quantityLabel: string | null;
  unit: string | null;
  totalCents: number;
  subscribed: boolean;
}

/**
 * The links of the test checkout page, which the app's wrapper template
 * passes as `links`. paid is where a person lands after Pay, such as the
 * subscription page. canceled is where Cancel leads: the subscribe page for
 * the same price and quantity, which the app builds.
 */
export interface TestCheckoutLinks {
  paid: string;
  canceled: (priceId: string, quantity: number) => string;
}

/**
 * Loads the test checkout page for the price whose id is `req.params.id`,
 * so the app's route for it has an `:id` segment, and for the `quantity` of
 * the query. The page exists only while the test checkout is open: with a
 * `checkout` hook, and on a deploy machine, it throws a NotFoundError. It
 * throws one too for a price that is not sold, and an AuthError when nobody
 * is signed in. It has a route's signature, so an app's route passes its
 * own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): TestCheckoutData {
  const userId = authorizeOwn();
  const plan = findPlanForSale(String(req.params?.id ?? ""));

  if (!testCheckoutOpen() || !plan) {
    throw new NotFoundError();
  }

  const quantity = quantityOf(queryValue(req, "quantity"));

  return {
    title: "Test Payment",
    plan,
    quantity,
    quantityLabel: null,
    unit: null,
    totalCents: plan.amountCents * quantity,
    subscribed: planOf(userId) !== null,
  };
}
