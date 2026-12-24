/** What a person can do in billing. The app's authorize hook is given one. */
export enum BillingAction {
  /** Open billing's pages and read the rows they list. */
  Read,

  /** Start an import of a vendor's history. A vendor package passes it. */
  Import,

  /** Add and change products, their features and their prices. */
  ManageCatalog,

  /** Cancel or resume any customer's subscription in billing's record. */
  ManageSubscriptions,

  /** Read and change the signed-in user's own subscription: subscribe, switch plan, cancel and resume. */
  ManageOwnSubscription,
}

/**
 * What the app's authorize hook is given with the action. userId is the
 * user whose subscription the action reads or changes, which for
 * `ManageOwnSubscription` is the answer of the app's `currentUserId` hook
 * and is never null: with nobody signed in billing refuses and the hook is
 * not called. For every other action it is null.
 */
export interface BillingRequest {
  userId: string | null;
}

/**
 * The vendor of every subscription and payment billing's test checkout
 * writes. No card was charged for a row with this vendor.
 */
export const TEST_VENDOR = "test";

/**
 * Whether a product is bought once or is a subscription. It is not stored:
 * a product is recurring when one of its prices has an interval.
 */
export enum ProductKind {
  OneTime = "oneTime",
  Recurring = "recurring",
}

/**
 * How often a price is charged. The values are the ones the check
 * constraints pricesIntervalCheck and subscriptionChangesIntervalCheck allow
 * in the interval column of billing.prices and billing.subscriptionChanges,
 * and a test compares the lists.
 */
export enum PriceInterval {
  Month = "month",
  Year = "year",
}

/**
 * The states of a subscription, in billing's own words. A vendor package
 * maps its vendor's word to one of these. The values are the ones the check
 * constraints subscriptionsStatusCheck and subscriptionChangesStatusCheck
 * allow in the status column of billing.subscriptions and
 * billing.subscriptionChanges, and a test compares the lists.
 */
export enum SubscriptionStatus {
  /** It was started and its first payment has not gone through. */
  Incomplete = "incomplete",

  /** It is in its trial and pays nothing yet. */
  Trialing = "trialing",

  /** It is paid. */
  Active = "active",

  /** Its latest payment failed and the vendor is trying again. */
  PastDue = "pastDue",

  /** The vendor stopped trying, and it is still open. */
  Unpaid = "unpaid",

  /** It is on hold and nothing is charged. */
  Paused = "paused",

  /** It is over. */
  Canceled = "canceled",
}

/**
 * What became of a payment. It is not stored: it is told from the sum of
 * the payment's refunds each time a payment is read.
 */
export enum PaymentState {
  /** Nothing was refunded. */
  Succeeded = "succeeded",

  /** Less than the gross amount was refunded. */
  PartiallyRefunded = "partiallyRefunded",

  /** The gross amount or more was refunded. */
  Refunded = "refunded",
}

/**
 * The states of a payout to the bank. The values are the ones the check
 * constraint payoutsStatusCheck allows in billing.payouts.status, and a test
 * compares the two lists.
 */
export enum PayoutStatus {
  /** The vendor has made it and has not sent it. */
  Pending = "pending",

  /** It was sent and has not arrived. */
  InTransit = "inTransit",

  /** It arrived. */
  Paid = "paid",

  /** It was called off before it was sent. */
  Canceled = "canceled",

  /** The bank refused it. */
  Failed = "failed",
}

/** Whether a row of a customer's activity is a payment or a refund. */
export enum ActivityKind {
  Payment = "payment",
  Refund = "refund",
}

/**
 * Something the business sells. kind is told from the product's prices.
 * description is what a pricing page says under the name, and null when
 * nothing was written. features is the bullet list a pricing page shows, in
 * order. trialDays is how many days a new subscription to the product is
 * tried before its first payment, and null for no trial. vendor and
 * vendorId are null for a row the app made itself.
 */
export interface Product {
  id: string;
  name: string;
  description: string | null;
  features: string[];
  kind: ProductKind;
  active: boolean;
  trialDays: number | null;
  vendor: string | null;
  vendorId: string | null;
}

/** What a product costs. interval is null for a price paid once. */
export interface Price {
  id: string;
  productId: string;
  amountCents: number;
  currency: string;
  interval: PriceInterval | null;
  active: boolean;
  vendor: string | null;
  vendorId: string | null;
}

/** A price with the name of its product, for a list. */
export interface PriceWithProduct extends Price {
  productName: string;
}

/** A price on the products page. url is its page at the vendor, or null. */
export interface CatalogPrice extends Price {
  url: string | null;
}

/**
 * A product on the products page, with its prices, the lowest amount first.
 * url is the product's page at the vendor, or null when the vendor does not
 * have the product.
 */
export interface CatalogProduct extends Product {
  url: string | null;
  prices: CatalogPrice[];
}

/**
 * What the products page saves for a product. With an id that product is
 * changed, and without one a product is added. features is the whole
 * feature list, in order. trialDays is the days of trial as they were
 * typed, such as "14": "" or nothing is no trial, and left out it keeps
 * what the product has.
 */
export interface SavedProduct {
  id?: string;
  name: string;
  description: string;
  features: string[];
  active: boolean;
  trialDays?: string | number | null;
}

/**
 * A price to add on the products page. amount is in dollars as it was
 * typed, such as "50" or "49.50". interval is null for a price paid once.
 */
export interface NewPrice {
  productId: string;
  amount: string;
  interval: PriceInterval | null;
}

/**
 * Who pays. email and name are null when no one gave one. userId is the id
 * of the app's user, a uuid the app fills. It is null for a customer the
 * app has not matched to a user, and no two customers have the same one.
 */
export interface Customer {
  id: string;
  email: string | null;
  name: string | null;
  userId: string | null;
  vendor: string | null;
  vendorId: string | null;
}

/** A customer with what they have paid, for a list. */
export interface CustomerWithTotals extends Customer {
  payments: number;
  grossCents: number;
}

/**
 * One payment or refund of a customer. A refund's amounts are negative.
 * description is the payment's, and for a refund it is that of the payment
 * refunded. It is null when the vendor gave no text. state is the payment's
 * state and null for a refund.
 */
export interface CustomerActivity {
  kind: ActivityKind;
  id: string;
  occurredAt: Date;
  description: string | null;
  state: PaymentState | null;
  grossCents: number;
  feeCents: number;
  netCents: number;
  currency: string;
  vendorId: string;
}

/**
 * A record of the app's own that one row of a list belongs with, such as
 * the row's journal entry. id is the record's id, which the page gives to
 * the `record` function of its `links` to get the record's address. text is
 * what the link reads.
 */
export interface RowRecord {
  id: string;
  text: string;
}

/**
 * What a customer has paid in all. paidCents is the gross of their
 * payments, refundedCents is what was refunded, and keptCents is paid less
 * refunded. It is not named netCents, because a payment's netCents is its
 * gross less the vendor's fee.
 */
export interface CustomerLifetime {
  paidCents: number;
  refundedCents: number;
  keptCents: number;
}

/**
 * A customer paying for a price again and again. startedAt is when it began,
 * which is the start of the trial when it has one. trialEndsAt is when its
 * trial ends or ended, and null with no trial. currentPeriodEndsAt is when
 * the period that is paid for ends. quantity is how many of the price it is
 * for: two licenses is 2. canceledAt is when the cancellation was requested
 * and endedAt is when it stopped being a subscription, so a subscription
 * canceled at the end of its period has canceledAt set and endedAt later.
 */
export interface Subscription {
  id: string;
  customerId: string;
  priceId: string | null;
  status: SubscriptionStatus;
  startedAt: Date;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  canceledAt: Date | null;
  endedAt: Date | null;
  quantity: number;
  vendor: string | null;
  vendorId: string | null;
}

/**
 * One row of a subscription's history: what its status, price and quantity
 * were from occurredAt until the next row of the same subscription. The
 * first row is written when the subscription is added, with occurredAt at
 * its startedAt. amountCents is the price of one, each interval, as it was
 * then. amountCents, interval and currency are null for a subscription with
 * no price. A row is never changed, so a past month is priced from what was
 * true in that month and not from the subscription's row today.
 */
export interface SubscriptionChange {
  id: string;
  subscriptionId: string;
  occurredAt: Date;
  status: SubscriptionStatus;
  amountCents: number | null;
  interval: PriceInterval | null;
  currency: string | null;
  quantity: number;
}

/**
 * Which rows of the history to list. subscriptionId keeps one
 * subscription's rows. from and until keep the rows whose occurredAt is at
 * or after from and before until.
 */
export interface SubscriptionChangeFilter {
  subscriptionId?: string;
  from?: Date;
  until?: Date;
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
 * The plan a user has: their running subscription with its price and
 * product. A subscription is running when it is trialing, active or pastDue
 * and has not ended. amountCents is the price of one, and quantity is how
 * many the subscription is for. canceledAt is set when the user asked to
 * cancel: the plan then runs until currentPeriodEndsAt. vendor is who bills
 * the subscription: a vendor's name, "test" for one the test checkout
 * made, or null for one the app made itself.
 */
export interface Plan {
  subscriptionId: string;
  customerId: string;
  productId: string;
  productName: string;
  priceId: string;
  amountCents: number;
  currency: string;
  interval: PriceInterval | null;
  quantity: number;
  status: SubscriptionStatus;
  startedAt: Date;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  canceledAt: Date | null;
  vendor: string | null;
}

/**
 * What `onPlanChanged` is given: the user, the plan they had and the plan
 * they have now. previous is null when they had none, and current is null
 * when they have none now.
 */
export interface PlanChange {
  userId: string;
  previous: Plan | null;
  current: Plan | null;
}

/**
 * One plan a pricing page offers: an active recurring price of an active
 * product. name, description, features and trialDays are the product's.
 */
export interface PlanForSale {
  priceId: string;
  productId: string;
  name: string;
  description: string | null;
  features: string[];
  amountCents: number;
  currency: string;
  interval: PriceInterval;
  trialDays: number | null;
}

/**
 * One product of the plans page with its price by the month and by the
 * year. One of the two is null for a product sold one way only.
 */
export interface PlanChoice {
  productId: string;
  name: string;
  description: string | null;
  features: string[];
  monthly: PlanForSale | null;
  yearly: PlanForSale | null;
}

/**
 * The products a pricing page offers from the rows of listPlans(), one for
 * each product with its monthly and yearly price, the lowest price first.
 */
export function planChoices(plans: PlanForSale[]): PlanChoice[] {
  const choices: PlanChoice[] = [];

  for (const plan of plans) {
    let choice = choices.find((each) => each.productId === plan.productId);

    if (!choice) {
      choice = {
        productId: plan.productId,
        name: plan.name,
        description: plan.description,
        features: plan.features,
        monthly: null,
        yearly: null,
      };

      choices.push(choice);
    }

    // The plans are in the order of their amount, so the first price of an
    // interval is the lowest one.
    if (plan.interval === PriceInterval.Month && choice.monthly === null) {
      choice.monthly = plan;
    }

    if (plan.interval === PriceInterval.Year && choice.yearly === null) {
      choice.yearly = plan;
    }
  }

  return choices;
}

/**
 * What the `checkout` hook is given: the user who subscribes, their email
 * from the `currentUserEmail` hook or null, the price they chose, how many
 * of it, and the days of trial the subscription starts with: the product's
 * trialDays, or null for no trial and for a user who has had a trial of the
 * product before. A vendor package gives the vendor the same number.
 */
export interface CheckoutRequest {
  userId: string;
  email: string | null;
  priceId: string;
  quantity: number;
  trialDays: number | null;
}

/**
 * What `startCheckout` returns. vendorUrl is the address of the payment
 * vendor's checkout, which the `checkout` hook answered. It is null with no
 * vendor: the subscribe page then opens billing's test checkout page.
 */
export interface CheckoutStart {
  vendorUrl: string | null;
}

/**
 * Money received. grossCents is what the buyer paid, tax included. feeCents
 * is what the vendor kept. netCents is gross less fee, the amount that
 * reaches the bank, and the database works it out. refundedCents is the sum
 * of the payment's refunds, and state is told from it. description is what
 * the payment was for, and null when the vendor gave no text.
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
  description: string | null;
  vendor: string;
  vendorId: string;
  refundedCents: number;
  state: PaymentState;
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
  status: PayoutStatus;
  vendor: string;
  vendorId: string;
}

/**
 * A product to add or change. With an id, that row is changed. Otherwise
 * the row with the same vendor and vendorId is changed, and a new row is
 * added when there is none. A description or features that is left out
 * keeps what the row has. A description of null or "" clears it, and
 * features replaces the whole list. trialDays left out keeps what the row
 * has, and null is no trial.
 */
export interface ProductInput {
  id?: string;
  name: string;
  description?: string | null;
  features?: string[];
  active?: boolean;
  trialDays?: number | null;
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
  email?: string | null;
  name?: string | null;
  userId?: string | null;
  vendor?: string;
  vendorId?: string;
}

/**
 * A subscription to add or change, found by id or by vendor and vendorId.
 * An optional field that is left out keeps the value the row has. On a new
 * row it is null, startedAt is now, and quantity is 1. changedAt is when a
 * change of status, price or quantity took effect, for the subscription's
 * history: left out, it is now, and for a new subscription its startedAt.
 */
export interface SubscriptionInput {
  id?: string;
  customerId: string;
  priceId?: string | null;
  status: SubscriptionStatus;
  changedAt?: Date;
  startedAt?: Date;
  trialEndsAt?: Date | null;
  currentPeriodEndsAt?: Date | null;
  canceledAt?: Date | null;
  endedAt?: Date | null;
  quantity?: number;
  vendor?: string;
  vendorId?: string;
}

/**
 * A payment that was paid, to record once. feeCents is what the vendor
 * kept and must be known when the payment is recorded, because onPaid is
 * called with it. The net amount is not given: it is gross less fee. With a
 * subscriptionId and no customerId, the payment takes the subscription's
 * customer.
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
  currency?: string;
  description?: string | null;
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

/**
 * A change of a recorded payout's status, as onPayoutChanged is given it:
 * the payout as it is now, and the status it had before.
 */
export interface PayoutChange {
  payout: Payout;
  previousStatus: PayoutStatus;
}

/** A payout to the bank, to record once. arrivalOn is "2026-12-14". */
export interface PayoutInput {
  vendor: string;
  vendorId: string;
  occurredAt?: Date;
  arrivalOn?: string | null;
  amountCents: number;
  currency?: string;
  status?: PayoutStatus;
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
 * Recurring revenue per month from the subscriptions that are paying: each
 * one's price times its quantity. A subscription is paying when its status
 * is active or pastDue and it has not ended. subscriptions is how many are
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
 * Money is whole cents, as an integer, wherever it is stored, sent or added
 * up. Dollars exist only where an amount is drawn on screen.
 */
export function toDollars(cents: number): number {
  return cents / 100;
}

/**
 * A subscription in one of these states is charged for its price. One that
 * is trialing pays nothing yet, so it is not.
 */
export function isPaying(status: SubscriptionStatus): boolean {
  return status === SubscriptionStatus.Active || status === SubscriptionStatus.PastDue;
}

/**
 * A subscription in one of these states is running: it is paying or in its
 * trial. In any other state it is not yet a subscription or it stopped.
 */
export function isRunning(status: SubscriptionStatus): boolean {
  return isPaying(status) || status === SubscriptionStatus.Trialing;
}

/**
 * Whether billing itself changes a subscription for its customer: one the
 * test checkout made or the app made itself. Any other subscription is
 * billed by its vendor and is changed there.
 */
export function isOwnRecord(vendor: string | null): boolean {
  return vendor === null || vendor === TEST_VENDOR;
}

/**
 * The end of the period that follows one ending at `from`: a month or a
 * year later, in UTC. anchorDay is the day of the month the subscription
 * renews on, 1 to 31. A month with fewer days ends on its last day, and the
 * month after goes back to the anchor, so a plan started on January 31 is
 * renewed on February 28 and then on March 31.
 */
export function nextPeriodEnd(from: Date, interval: PriceInterval, anchorDay: number = from.getUTCDate()): Date {
  const months = from.getUTCMonth() + (interval === PriceInterval.Year ? 12 : 1);
  const year = from.getUTCFullYear() + Math.floor(months / 12);
  const month = months % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

  return new Date(Date.UTC(
    year,
    month,
    Math.min(anchorDay, lastDay),
    from.getUTCHours(),
    from.getUTCMinutes(),
    from.getUTCSeconds(),
    from.getUTCMilliseconds(),
  ));
}

/**
 * What a price comes to per month for a quantity: the price times the
 * quantity, and a twelfth of that, rounded to a whole cent, for a yearly
 * price. A price paid once has no interval and comes to nothing.
 */
export function monthlyCents(amountCents: number, interval: PriceInterval | null, quantity: number = 1): number {
  switch (interval) {
    case PriceInterval.Month:
      return amountCents * quantity;

    case PriceInterval.Year:
      return Math.round(amountCents * quantity / 12);

    default:
      return 0;
  }
}

/**
 * The fields of a subscription and its price that recurring revenue is told
 * from. amountCents is null for a subscription with no price.
 */
export interface RecurringTerms {
  status: SubscriptionStatus;
  amountCents: number | null;
  interval: PriceInterval | null;
  quantity: number;
  endedAt?: Date | null;
}

/**
 * What a subscription adds to recurring revenue per month at a time: its
 * price per month for its quantity when it is paying and has not ended, and
 * nothing otherwise. This is the one definition of recurring revenue.
 * Billing's overview calls it, and an app calls it for the numbers it hands
 * to another package. A row of listSubscriptions() fits, and so does a row
 * of listSubscriptionChanges(), which gives what the subscription added
 * from that row until the next.
 */
export function recurringCents(subscription: RecurringTerms, at: Date = new Date()): number {
  if (!isPaying(subscription.status) || subscription.amountCents === null) {
    return 0;
  }

  if (subscription.endedAt && subscription.endedAt.getTime() <= at.getTime()) {
    return 0;
  }

  return monthlyCents(subscription.amountCents, subscription.interval, subscription.quantity);
}

/**
 * What a list page asks for. text keeps the rows that contain it, and ""
 * or nothing keeps every row. page is the page, counted from 1.
 */
export interface ListFilter {
  text?: string;
  page?: number;
}

/** A filter of payments: the text is looked for in the customer, the description and the vendor's id. */
export interface PaymentFilter extends ListFilter {
  state?: PaymentState;
}

/** A filter of subscriptions: the text is looked for in the customer and the product. */
export interface SubscriptionFilter extends ListFilter {
  status?: SubscriptionStatus;
}

/** A filter of customers: the text is looked for in the email and the name. */
export type CustomerFilter = ListFilter;

/** A filter of payouts. */
export interface PayoutFilter {
  status?: PayoutStatus;
  page?: number;
}

/**
 * One page of a list. total is the count of every row that matches the
 * filter, page is the page that was read (the last page when a later one
 * was asked for), pages is how many pages there are, never less than 1, and
 * pageSize is the most rows one page holds.
 */
export interface PageCount {
  total: number;
  page: number;
  pages: number;
  pageSize: number;
}

export interface PaymentPage extends PageCount {
  payments: PaymentWithCustomer[];
}

export interface SubscriptionPage extends PageCount {
  subscriptions: SubscriptionWithDetails[];
}

export interface CustomerPage extends PageCount {
  customers: CustomerWithTotals[];
}

export interface PayoutPage extends PageCount {
  payouts: Payout[];
}
