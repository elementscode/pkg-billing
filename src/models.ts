/** What a person can do in billing. The app's authorize hook is given one. */
export enum BillingAction {
  /** Open billing's pages and read the rows they list. */
  Read,

  /** Start an import of a vendor's history. A vendor package passes it. */
  Import,
}

export type ProductKind = "one_time" | "recurring";

export type PriceInterval = "month" | "year";

/** Something the business sells. */
export interface Product {
  id: string;
  name: string;
  kind: ProductKind;
  active: boolean;
  vendor: string;
  vendorId: string;
}

/** What a product costs. interval is null for a price paid once. */
export interface Price {
  id: string;
  productId: string;
  amountCents: number;
  currency: string;
  interval: PriceInterval | null;
  active: boolean;
  vendor: string;
  vendorId: string;
}

/** A price with the name of its product, for a list. */
export interface PriceWithProduct extends Price {
  productName: string;
}

/**
 * Who pays. userId is the app's own id for the person, filled by the app.
 * It is null for a customer the app has not matched to a user.
 */
export interface Customer {
  id: string;
  email: string;
  name: string;
  userId: string | null;
  vendor: string;
  vendorId: string;
}

/** A customer with what they have paid, for a list. */
export interface CustomerWithTotals extends Customer {
  payments: number;
  grossCents: number;
}

/**
 * A customer paying for a price again and again. startedAt is when it began,
 * which is the start of the trial when it has one. trialEnd is when its
 * trial ends or ended, and null with no trial. quantity is how many of the
 * price it is for: two licenses is 2. canceledAt is when the cancellation
 * was requested and endedAt is when it stopped being a subscription, so a
 * subscription canceled at the end of its period has canceledAt set and
 * endedAt later. startedAt is null for a row no one gave a start.
 */
export interface Subscription {
  id: string;
  customerId: string;
  priceId: string | null;
  status: string;
  currentPeriodEnd: Date | null;
  canceledAt: Date | null;
  startedAt: Date | null;
  trialEnd: Date | null;
  quantity: number;
  endedAt: Date | null;
  vendor: string;
  vendorId: string;
}

/** A subscription with its customer, product and price, for a list. */
export interface SubscriptionWithDetails extends Subscription {
  customerEmail: string;
  customerName: string;
  productName: string;
  amountCents: number;
  currency: string;
  interval: PriceInterval | null;
}

/**
 * Money received. grossCents is what the buyer paid, tax included. feeCents
 * is what the vendor kept. netCents is gross less fee, the amount that
 * reaches the bank. status is "succeeded", then "partially_refunded" or
 * "refunded" once refunds are recorded.
 */
export interface Payment {
  id: string;
  customerId: string | null;
  subscriptionId: string | null;
  occurredAt: Date;
  grossCents: number;
  feeCents: number;
  taxCents: number;
  netCents: number;
  currency: string;
  description: string;
  vendor: string;
  vendorId: string;
  status: string;
}

/** A payment with its customer, for a list. */
export interface PaymentWithCustomer extends Payment {
  customerEmail: string;
  customerName: string;
}

export interface Refund {
  id: string;
  paymentId: string;
  occurredAt: Date;
  amountCents: number;
  feeRefundedCents: number;
  vendor: string;
  vendorId: string;
}

/**
 * Money the vendor sent to the bank. arrivalOn is a calendar day,
 * "2026-12-14", or null when the vendor gave none.
 */
export interface Payout {
  id: string;
  occurredAt: Date;
  arrivalOn: string | null;
  amountCents: number;
  currency: string;
  vendor: string;
  vendorId: string;
  status: string;
}

/**
 * A product to add or change. With an id, that row is changed. Otherwise
 * the row with the same vendor and vendorId is changed, and a new row is
 * added when there is none.
 */
export interface ProductInput {
  id?: string;
  name: string;
  kind?: ProductKind;
  active?: boolean;
  vendor?: string;
  vendorId?: string;
}

/** A price to add or change, found the same way as a product. */
export interface PriceInput {
  id?: string;
  productId: string;
  amountCents: number;
  currency?: string;
  interval?: PriceInterval | null;
  active?: boolean;
  vendor?: string;
  vendorId?: string;
}

/**
 * A customer to add or change. With an id, that row is changed, which is
 * how a vendor package puts its own id on a customer the app made. Otherwise
 * the row with the same vendor and vendorId is changed, then the row with
 * the same userId, and a new row is added when there is none. A userId that
 * is left out keeps the one the row has.
 */
export interface CustomerInput {
  id?: string;
  email?: string;
  name?: string;
  userId?: string | null;
  vendor?: string;
  vendorId?: string;
}

/**
 * A subscription to add or change, found by id or by vendor and vendorId.
 * An optional field that is left out keeps the value the row has. On a new
 * row it is null, and quantity is 1.
 */
export interface SubscriptionInput {
  id?: string;
  customerId: string;
  priceId?: string | null;
  status: string;
  currentPeriodEnd?: Date | null;
  canceledAt?: Date | null;
  startedAt?: Date | null;
  trialEnd?: Date | null;
  quantity?: number;
  endedAt?: Date | null;
  vendor?: string;
  vendorId?: string;
}

/**
 * A payment that was paid, to record once. feeCents is what the vendor
 * kept and must be known when the payment is recorded, because onPaid is
 * called with it. netCents is gross less fee when left out.
 */
export interface PaymentInput {
  vendor: string;
  vendorId: string;
  customerId?: string | null;
  subscriptionId?: string | null;
  occurredAt?: Date;
  grossCents: number;
  feeCents?: number;
  taxCents?: number;
  netCents?: number;
  currency?: string;
  description?: string;
}

/** A refund of a recorded payment, to record once. */
export interface RefundInput {
  vendor: string;
  vendorId: string;
  paymentId: string;
  occurredAt?: Date;
  amountCents: number;
  feeRefundedCents?: number;
}

/** A payout to the bank, to record once. arrivalOn is "2026-12-14". */
export interface PayoutInput {
  vendor: string;
  vendorId: string;
  occurredAt?: Date;
  arrivalOn?: string | null;
  amountCents: number;
  currency?: string;
  status?: string;
}

/**
 * What a record function returns: the row, and whether this call added it.
 * isNew is false when the vendor record was seen before. Nothing was
 * changed then and no hook was called.
 */
export interface Recorded<T> {
  record: T;
  isNew: boolean;
}

/**
 * What the app's checkout function is given: the price to sell, its
 * product, and the customer who buys. It returns the URL to send the buyer
 * to. successUrl and cancelUrl are where the buyer lands afterwards.
 */
export interface CheckoutRequest {
  price: Price;
  product: Product;
  customer: Customer;
  quantity?: number;
  successUrl?: string;
  cancelUrl?: string;
}

/** Who is buying, as the app knows them. */
export interface Buyer {
  userId?: string;
  email: string;
  name?: string;
}

/** Where to send the buyer after a checkout. */
export interface CheckoutUrls {
  quantity?: number;
  successUrl?: string;
  cancelUrl?: string;
}

/**
 * Recurring revenue per month from the subscriptions that are paying: each
 * one's price times its quantity. A subscription is paying when its status
 * is active or past_due and it has not ended. subscriptions is how many are
 * paying. trials is how many are trialing and have not ended: they pay
 * nothing yet, so they are in neither monthlyCents nor subscriptions.
 */
export interface RecurringRevenue {
  monthlyCents: number;
  subscriptions: number;
  trials?: number;
  currency: string;
}

/** The payments and refunds of one month. month is "2026-12". */
export interface MonthOfPayments {
  month: string;
  payments: number;
  grossCents: number;
  feeCents: number;
  netCents: number;
  refundedCents: number;
}

/**
 * The attributes of each page's View template, as the page function with
 * the same name returns them. path is where the app mounted billing's
 * router.
 */
export interface OverviewViewData {
  path: string;
  revenue: RecurringRevenue;
  months: MonthOfPayments[];
  payments: PaymentWithCustomer[];
}

export interface PaymentsViewData {
  path: string;
  payments: PaymentWithCustomer[];
}

export interface SubscriptionsViewData {
  path: string;
  subscriptions: SubscriptionWithDetails[];
}

export interface CustomersViewData {
  path: string;
  currency: string;
  customers: CustomerWithTotals[];
}

export interface ProductsViewData {
  path: string;
  products: Product[];
  prices: PriceWithProduct[];
}

export interface PayoutsViewData {
  path: string;
  payouts: Payout[];
}

/**
 * Money is whole cents, as an integer, wherever it is stored, sent or added
 * up. Dollars exist only where an amount is drawn on screen.
 */
export function toDollars(cents: number): number {
  return cents / 100;
}

/**
 * A subscription in one of these states is paying. One that is trialing
 * pays nothing yet, so it is not.
 */
export function isPaying(status: string): boolean {
  return status === "active" || status === "past_due";
}
