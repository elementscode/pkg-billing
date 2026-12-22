import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, PaymentWithCustomer } from "../../models";
import { listPayments } from "../../services";

/**
 * What the payments page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it.
 */
export interface PaymentsData {
  title: string;
  path: string;
  payments: PaymentWithCustomer[];
}

/**
 * Loads the payments page: every payment, the newest first. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): PaymentsData {
  authorize(BillingAction.Read);

  return {
    title: "Payments",
    path: billingOptions().path,
    payments: listPayments(),
  };
}
