import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, Payout } from "../../models";
import { listPayouts } from "../../services";

/**
 * What the payouts page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it.
 */
export interface PayoutsData {
  title: string;
  path: string;
  payouts: Payout[];
}

/**
 * Loads the payouts page: every payout to the bank. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PayoutsData {
  authorize(BillingAction.Read);

  return {
    title: "Payouts",
    path: billingOptions().path,
    payouts: listPayouts(),
  };
}
