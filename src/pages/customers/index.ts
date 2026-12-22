import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, CustomerWithTotals } from "../../models";
import { listCustomers } from "../../services";

/**
 * What the customers page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it.
 */
export interface CustomersData {
  title: string;
  path: string;
  currency: string;
  customers: CustomerWithTotals[];
}

/**
 * Loads the customers page: every customer with what they have paid. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): CustomersData {
  authorize(BillingAction.Read);

  return {
    title: "Customers",
    path: billingOptions().path,
    currency: billingOptions().currency,
    customers: listCustomers(),
  };
}
