import { Request, Response } from "@elements/app";
import { currentUser } from "../../configure";
import { PlanChoice, PriceInterval, planChoices } from "../../models";
import { queryMember } from "../../query";
import { listPlans, planOf } from "../../services";

/**
 * What the plans page shows: each product that is sold with its price by
 * the month and by the year. title is the page's title, for the app's
 * <title>. interval is which of the two prices each plan shows, and
 * bothIntervals is whether the page offers the choice. currentPriceId and
 * currentProductId are the plan the signed-in user has, and null for a
 * visitor and for a user with no plan.
 *
 * Three members are null from load, and an app's route sets them on what
 * load returns. intro is a sentence or two under the heading. unit is what
 * one of a price is, in the singular, such as "seat": the page then writes
 * "a seat, each month" after each price. recommendedProductId is the
 * product the page marks as recommended, whose button is the one filled
 * button of the page.
 */
export interface PlansData {
  title: string;
  intro: string | null;
  unit: string | null;
  recommendedProductId: string | null;
  choices: PlanChoice[];
  interval: PriceInterval;
  bothIntervals: boolean;
  currentPriceId: string | null;
  currentProductId: string | null;
}

/**
 * The links of the plans page, which the app's wrapper template passes as
 * `links`. subscribe is the address the app routes the subscribe page at
 * for a price. subscription is the address of the subscription page, or
 * null for an app that does not route it: the user's own plan then has no
 * link.
 */
export interface PlansLinks {
  subscribe: (priceId: string) => string;
  subscription: string | null;
}

/**
 * Loads the plans page. It is a page a visitor opens before signing in, so
 * it asks the `authorize` hook nothing. `interval=month` or `interval=year`
 * in the query chooses which price each plan shows. With neither, it is the
 * interval of the user's own plan, or by the month when a plan is sold that
 * way. It has a route's signature, so an app's route passes its own req and
 * res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PlansData {
  const userId = currentUser();
  const plan = userId === null ? null : planOf(userId);
  const choices = planChoices(listPlans());
  const monthly = choices.some((choice) => choice.monthly !== null);
  const yearly = choices.some((choice) => choice.yearly !== null);
  const usual = monthly ? PriceInterval.Month : PriceInterval.Year;

  return {
    title: "Plans",
    intro: null,
    unit: null,
    recommendedProductId: null,
    choices,
    interval: queryMember(req, "interval", PriceInterval) ?? plan?.interval ?? usual,
    bothIntervals: monthly && yearly,
    currentPriceId: plan?.priceId ?? null,
    currentProductId: plan?.productId ?? null,
  };
}
