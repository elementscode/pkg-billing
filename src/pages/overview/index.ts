import { Request, Response } from "@elements/app";
import { authorize } from "../../configure";
import { BillingAction, MonthOfPayments, PaymentWithCustomer, RecurringRevenue } from "../../models";
import { listPayments, monthlyRecurringRevenue, paymentsByMonth } from "../../services";

/**
 * What the overview page shows. title is the page's title, for the app's
 * <title>.
 */
export interface OverviewData {
  title: string;
  revenue: RecurringRevenue;
  months: MonthOfPayments[];
  payments: PaymentWithCustomer[];
}

/**
 * The links of the overview page, which the app's wrapper template passes
 * as `links`. payments is the address the app routes the payments page at.
 */
export interface OverviewLinks {
  payments: string;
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
    revenue: monthlyRecurringRevenue(),
    months: paymentsByMonth(12),
    payments: listPayments(10),
  };
}
