import { Request } from "@elements/app";
import { authorize, billingOptions } from "./configure";
import {
  BillingAction,
  CustomersViewData,
  OverviewViewData,
  PaymentsViewData,
  PayoutsViewData,
  ProductsViewData,
  SubscriptionsViewData,
} from "./models";
import {
  listCustomers,
  listPayments,
  listPayouts,
  listPrices,
  listProducts,
  listSubscriptions,
  monthlyRecurringRevenue,
  paymentsByMonth,
} from "./services";

/**
 * Each function here is one page of billing: it checks access and returns
 * the attributes of that page's View template. The package's own pages call
 * them, and so does an app that renders a View inside its own layout.
 */

/**
 * The overview page, for OverviewView: recurring revenue, the last twelve
 * months of payments and the ten latest payments.
 *
 * @server
 */
export function overviewPage(req: Request): OverviewViewData {
  authorize(BillingAction.Read);

  return {
    path: billingOptions().path,
    revenue: monthlyRecurringRevenue(),
    months: paymentsByMonth(12),
    payments: listPayments(10),
  };
}

/**
 * The payments page, for PaymentsView.
 *
 * @server
 */
export function paymentsPage(req: Request): PaymentsViewData {
  authorize(BillingAction.Read);

  return {
    path: billingOptions().path,
    payments: listPayments(),
  };
}

/**
 * The subscriptions page, for SubscriptionsView.
 *
 * @server
 */
export function subscriptionsPage(req: Request): SubscriptionsViewData {
  authorize(BillingAction.Read);

  return {
    path: billingOptions().path,
    subscriptions: listSubscriptions(),
  };
}

/**
 * The customers page, for CustomersView.
 *
 * @server
 */
export function customersPage(req: Request): CustomersViewData {
  authorize(BillingAction.Read);

  return {
    path: billingOptions().path,
    currency: billingOptions().currency,
    customers: listCustomers(),
  };
}

/**
 * The products page, for ProductsView.
 *
 * @server
 */
export function productsPage(req: Request): ProductsViewData {
  authorize(BillingAction.Read);

  return {
    path: billingOptions().path,
    products: listProducts(),
    prices: listPrices(),
  };
}

/**
 * The payouts page, for PayoutsView.
 *
 * @server
 */
export function payoutsPage(req: Request): PayoutsViewData {
  authorize(BillingAction.Read);

  return {
    path: billingOptions().path,
    payouts: listPayouts(),
  };
}
