import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, Payout, PayoutStatus } from "../../models";
import { queryMember, queryPage } from "../../query";
import { pagePayouts } from "../../services";

/**
 * What the payouts page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it. status is the status that was asked for, and
 * "" for every status. payouts is one page of the payouts that match, total
 * is the count of all that match, and page and pages say which page it is.
 */
export interface PayoutsData {
  title: string;
  path: string;
  status: PayoutStatus | "";
  payouts: Payout[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
}

/**
 * Loads the payouts page: one page of the payouts to the bank, the newest
 * first. The query's `status` keeps one status, and `page` is the page. It
 * has a route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PayoutsData {
  authorize(BillingAction.Read);

  const status = queryMember(req, "status", PayoutStatus);

  return {
    title: "Payouts",
    path: billingOptions().path,
    status: status ?? "",
    ...pagePayouts({ status, page: queryPage(req) }),
  };
}
