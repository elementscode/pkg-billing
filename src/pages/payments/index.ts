import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, PaymentState, PaymentWithCustomer, RowLink } from "../../models";
import { queryMember, queryPage, queryValue } from "../../query";
import { pagePayments } from "../../services";

/**
 * What the payments page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it. text and state are the filter that was asked
 * for, and state is "" for every state. payments is one page of the
 * payments that match, total is the count of all that match, and page and
 * pages say which page it is. linksLabel and links are set by an app that
 * links each payment to a record of its own: linksLabel is the heading of
 * the column of links, and links has the link of each payment by its id.
 * load leaves both out, and the page then has no such column.
 */
export interface PaymentsData {
  title: string;
  path: string;
  text: string;
  state: PaymentState | "";
  payments: PaymentWithCustomer[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  linksLabel?: string;
  links?: Record<string, RowLink>;
}

/**
 * Loads the payments page: one page of the payments, the newest first. The
 * query's `q` keeps the payments whose customer, description or vendor id
 * contains the text, `status` keeps one state, and `page` is the page. It
 * has a route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PaymentsData {
  authorize(BillingAction.Read);

  const text = queryValue(req, "q").trim();
  const state = queryMember(req, "status", PaymentState);

  return {
    title: "Payments",
    path: billingOptions().path,
    text,
    state: state ?? "",
    ...pagePayments({ text, state, page: queryPage(req) }),
  };
}
