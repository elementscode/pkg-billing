import { Request, Response } from "@elements/app";
import { authorize } from "../../configure";
import { BillingAction, PaymentState, PaymentWithCustomer, RowRecord } from "../../models";
import { queryMember, queryPage, queryValue } from "../../query";
import { pagePayments } from "../../services";

/**
 * What the payments page shows. title is the page's title, for the app's
 * <title>. text and state are the filter that was asked
 * for, and state is "" for every state. payments is one page of the
 * payments that match, total is the count of all that match, and page and
 * pages say which page it is. recordsLabel and records are set by an app
 * that links each payment to a record of its own: recordsLabel is the
 * heading of the column of links, and records has the record of each
 * payment by the payment's id. load leaves both out, and the page then has
 * no such column.
 */
export interface PaymentsData {
  title: string;
  text: string;
  state: PaymentState | "";
  payments: PaymentWithCustomer[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
  recordsLabel?: string;
  records?: Record<string, RowRecord>;
}

/**
 * The links of the payments page, which the app's wrapper template passes
 * as `links`. record returns the address of the app's own record with the
 * id, for the records the app put in the data's `records`. It is null for
 * an app with no page for such a record: a record's text is then written
 * with no link.
 */
export interface PaymentsLinks {
  record: ((id: string) => string) | null;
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
    text,
    state: state ?? "",
    ...pagePayments({ text, state, page: queryPage(req) }),
  };
}
