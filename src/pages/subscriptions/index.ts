import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, SubscriptionStatus, SubscriptionWithDetails } from "../../models";
import { queryMember, queryPage, queryValue } from "../../query";
import { pageSubscriptions } from "../../services";

/**
 * What the subscriptions page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it. text and status are the filter that was asked
 * for, and status is "" for every status. subscriptions is one page of the
 * subscriptions that match, total is the count of all that match, and page
 * and pages say which page it is.
 */
export interface SubscriptionsData {
  title: string;
  path: string;
  text: string;
  status: SubscriptionStatus | "";
  subscriptions: SubscriptionWithDetails[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
}

/**
 * Loads the subscriptions page: one page of the subscriptions, the newest
 * first. The query's `q` keeps the subscriptions whose customer or product
 * contains the text, `status` keeps one status, and `page` is the page. It
 * has a route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): SubscriptionsData {
  authorize(BillingAction.Read);

  const text = queryValue(req, "q").trim();
  const status = queryMember(req, "status", SubscriptionStatus);

  return {
    title: "Subscriptions",
    path: billingOptions().path,
    text,
    status: status ?? "",
    ...pageSubscriptions({ text, status, page: queryPage(req) }),
  };
}
