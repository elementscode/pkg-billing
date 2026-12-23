import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, Payout, PayoutStatus, RowLink } from "../../models";
import { queryMember, queryPage } from "../../query";
import { pagePayouts } from "../../services";

/**
 * What the payouts page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it. status is the status that was asked for, and
 * "" for every status. payouts is one page of the payouts that match, total
 * is the count of all that match, and page and pages say which page it is.
 * linksLabel and links are set by an app that links each payout to a record
 * of its own: linksLabel is the heading of the column of links, and links
 * has the link of each payout by its id. load leaves both out, and the page
 * then has no such column.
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
  linksLabel?: string;
  links?: Record<string, RowLink>;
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
