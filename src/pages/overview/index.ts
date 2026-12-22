import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, MonthOfPayments, PaymentWithCustomer, RecurringRevenue } from "../../models";
import { listPayments, monthlyRecurringRevenue, paymentsByMonth } from "../../services";

/**
 * What the overview page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it.
 */
export interface OverviewData {
  title: string;
  path: string;
  revenue: RecurringRevenue;
  months: MonthOfPayments[];
  payments: PaymentWithCustomer[];
}

/**
 * Loads the overview page: recurring revenue, the last twelve months of payments
 * and the ten latest payments. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): OverviewData {
  authorize(BillingAction.Read);

  return {
    title: "Billing",
    path: billingOptions().path,
    revenue: monthlyRecurringRevenue(),
    months: paymentsByMonth(12),
    payments: listPayments(10),
  };
}
