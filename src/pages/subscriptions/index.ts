import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, SubscriptionWithDetails } from "../../models";
import { listSubscriptions } from "../../services";

/**
 * What the subscriptions page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it.
 */
export interface SubscriptionsData {
  title: string;
  path: string;
  subscriptions: SubscriptionWithDetails[];
}

/**
 * Loads the subscriptions page: every subscription, the newest first. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): SubscriptionsData {
  authorize(BillingAction.Read);

  return {
    title: "Subscriptions",
    path: billingOptions().path,
    subscriptions: listSubscriptions(),
  };
}
