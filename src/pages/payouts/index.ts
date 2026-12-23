import { Request, Response } from "@elements/app";
import { authorize } from "../../configure";
import { BillingAction, Payout, PayoutStatus, RowRecord } from "../../models";
import { queryMember, queryPage } from "../../query";
import { pagePayouts } from "../../services";

/**
 * What the payouts page shows. title is the page's title, for the app's
 * <title>. status is the status that was asked for, and
 * "" for every status. payouts is one page of the payouts that match, total
 * is the count of all that match, and page and pages say which page it is.
 * recordsLabel and records are set by an app that links each payout to a
 * record of its own: recordsLabel is the heading of the column of links,
 * and records has the record of each payout by the payout's id. load leaves
 * both out, and the page then has no such column.
 */
export interface PayoutsData {
  title: string;
  status: PayoutStatus | "";
  payouts: Payout[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  recordsLabel?: string;
  records?: Record<string, RowRecord>;
}

/**
 * The links of the payouts page, which the app's wrapper template passes as
 * `links`. record returns the address of the app's own record with the id,
 * for the records the app put in the data's `records`. It is null for an
 * app with no page for such a record: a record's text is then written with
 * no link.
 */
export interface PayoutsLinks {
  record: ((id: string) => string) | null;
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
    status: status ?? "",
    ...pagePayouts({ status, page: queryPage(req) }),
  };
}
