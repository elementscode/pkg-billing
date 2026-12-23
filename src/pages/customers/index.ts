import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, CustomerWithTotals } from "../../models";
import { queryPage, queryValue } from "../../query";
import { pageCustomers } from "../../services";

/**
 * What the customers page shows. title is the page's title, for the app's
 * <title>. text is the search that was asked for.
 * customers is one page of the customers that match, total is the count of
 * all that match, and page and pages say which page it is.
 */
export interface CustomersData {
  title: string;
  currency: string;
  text: string;
  customers: CustomerWithTotals[];
  total: number;
  page: number;
  pages: number;
  pageSize: number;
}

/**
 * The links of the customers page, which the app's wrapper template passes
 * as `links`. customer returns the address the app routes the customer page
 * at for the customer with the id, or is null for an app that does not
 * route it: each customer's name is then text with no link.
 */
export interface CustomersLinks {
  customer: ((id: string) => string) | null;
}

/**
 * Loads the customers page: one page of the customers with what they have
 * paid, the largest sum first. The query's `q` keeps the customers whose
 * email or name contains the text, and `page` is the page. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): CustomersData {
  authorize(BillingAction.Read);

  const text = queryValue(req, "q").trim();

  return {
    title: "Customers",
    currency: billingOptions().currency,
    text,
    ...pageCustomers({ text, page: queryPage(req) }),
  };
}
