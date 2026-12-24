import { NotFoundError, Request, Response, db, session, test, equal } from "@elements/app";
import { BillingHooks, BillingOptions, authorize, configure as setHooks } from "./configure";
import {
  ActivityKind,
  BillingAction,
  Payment,
  PaymentState,
  PayoutStatus,
  PriceInterval,
  ProductKind,
  Refund,
  Subscription,
  SubscriptionStatus,
  isPaying,
  isRunning,
  monthlyCents,
  recurringCents,
} from "./models";
import {
  findCustomer,
  findCustomerByUserId,
  findPayment,
  findPrice,
  findProduct,
  findSubscription,
  findSubscriptionByVendorId,
  listPayments,
  listPayouts,
  listProducts,
  listRefunds,
  listSubscriptions,
  monthlyRecurringRevenue,
  paymentsByMonth,
  recordEvent,
  recordPayment,
  recordPayout,
  recordRefund,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";
import loadCustomer, { lifetimeOf } from "./pages/customer";
import { Customer as CustomerPage } from "./pages/customer/template";
import loadCustomers from "./pages/customers";
import { Customers as CustomersPage } from "./pages/customers/template";
import loadOverview from "./pages/overview";
import { Overview as OverviewPage } from "./pages/overview/template";
import loadPayments from "./pages/payments";
import { Payments as PaymentsPage } from "./pages/payments/template";
import loadPayouts from "./pages/payouts";
import loadProducts from "./pages/products";
import { Products as ProductsPage } from "./pages/products/template";
import loadSubscriptions from "./pages/subscriptions";
import { Subscriptions as SubscriptionsPage } from "./pages/subscriptions/template";

/* A page's load function is given a request and a response. The pages read
   only req.params, so the tests pass these. */
const REQ = {} as Request;
const RES = {} as Response;

/*
 * Sets billing up as an app does and signs a user in, because billing
 * refuses a request with no user before it asks a hook. A test starts with
 * nobody signed in. signed-out.test.ts tests that refusal.
 */
function configure(opts?: BillingOptions, fns?: BillingHooks): void {
  session.login("019b0000-0000-7000-8000-0000000000a1");
  setHooks(opts, fns);
}

/* The overview page's links, as an app's wrapper template passes them. */
const OVERVIEW_LINKS = { payments: "/app/all-payments" };

/** A request for the customer page of one customer. */
function customerRequest(id: string): Request {
  return { params: { id } } as unknown as Request;
}

/** An authorize hook that throws for one action and allows the others. */
function refuse(action: BillingAction): (asked: BillingAction) => boolean {
  return (asked) => {
    if (asked === action) {
      throw new Error("refused");
    }

    return true;
  };
}

/** True when the call throws the error of the `refuse` hook. */
async function refused(call: () => unknown): Promise<boolean> {
  try {
    await call();
  } catch (error) {
    return (error as Error).message === "refused";
  }

  return false;
}

/** The message of what the call throws, or "" when it throws nothing. */
async function thrown(call: () => unknown): Promise<string> {
  try {
    await call();
  } catch (error) {
    return (error as Error).message;
  }

  return "";
}

/* The ids of three of the app's users. A customer's userId is a uuid. */
const U1 = "019b0000-0000-7000-8000-000000000001";
const U2 = "019b0000-0000-7000-8000-000000000002";
const NOBODY = "019b0000-0000-7000-8000-00000000000f";

const PAID = {
  vendor: "testpay",
  vendorId: "pay_1",
  occurredAt: new Date("2026-11-03T12:00:00Z"),
  grossCents: 5000,
  feeCents: 175,
  description: "Team plan",
};

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("billing", () => {
  test("recordPayment sets net from gross and fee and calls onPaid once", async () => {
    const paid: Payment[] = [];

    configure({}, { onPaid: (payment) => { paid.push(payment); } });

    const first = await recordPayment(PAID);
    const again = await recordPayment({ ...PAID, grossCents: 9999 });

    equal(first.isNew, true);
    equal(again.isNew, false);
    equal(again.record.id, first.record.id);
    equal(again.record.grossCents, 5000);
    equal(first.record.netCents, 4825);
    equal(paid.length, 1);
    equal(paid[0].feeCents, 175);
    // Another test file commits its own payments, under another vendor.
    equal(listPayments().filter((payment) => payment.vendor === PAID.vendor).length, 1);
  });

  test("recordRefund marks the payment and calls onRefunded with both, once", async () => {
    const seen: { refund: Refund; payment: Payment }[] = [];

    configure({}, { onRefunded: (refund, payment) => { seen.push({ refund, payment }); } });

    const payment = (await recordPayment(PAID)).record;
    const part = { vendor: "testpay", vendorId: "re_1", paymentId: payment.id, amountCents: 2000 };

    await recordRefund(part);
    await recordRefund(part);

    equal(seen.length, 1);
    equal(seen[0].payment.state, PaymentState.PartiallyRefunded);
    equal(seen[0].payment.refundedCents, 2000);
    equal(listRefunds(payment.id).length, 1);

    await recordRefund({ vendor: "testpay", vendorId: "re_2", paymentId: payment.id, amountCents: 3000 });

    equal(seen[1].payment.state, PaymentState.Refunded);
    equal(seen[1].payment.refundedCents, 5000);
    equal(findPayment(payment.id).state, PaymentState.Refunded);
    equal(listPayments().find((each) => each.id === payment.id)?.state, PaymentState.Refunded);
  });

  test("recordPayout is recorded once and keeps its arrival day", async () => {
    let calls = 0;

    configure({}, { onPayout: () => { calls += 1; } });

    const payout = { vendor: "testpay", vendorId: "po_1", amountCents: 4825, arrivalOn: "2026-11-05" };

    await recordPayout(payout);
    await recordPayout(payout);

    equal(calls, 1);
    equal(listPayouts().length, 1);
    equal(listPayouts()[0].arrivalOn, "2026-11-05");
    equal(listPayouts()[0].status, PayoutStatus.Paid);
    equal(listPayouts()[0].currency, "USD");
  });

  test("upsertCustomer keeps one row per vendor id and keeps the userId", () => {
    const first = upsertCustomer({ vendor: "testpay", vendorId: "cus_1", email: "ada@example.com", userId: U1 });
    const second = upsertCustomer({ vendor: "testpay", vendorId: "cus_1", email: "ada@example.org" });

    equal(second.id, first.id);
    equal(second.email, "ada@example.org");
    equal(second.userId, U1);
  });

  test("upsertCustomer with an id puts a vendor id on a customer the app made", () => {
    const made = upsertCustomer({ email: "ada@example.com", userId: U1 });

    upsertCustomer({ id: made.id, vendor: "testpay", vendorId: "cus_9" });

    equal(findCustomer(made.id).vendorId, "cus_9");
    equal(findCustomer(made.id).email, "ada@example.com");
  });

  test("subscriptions report changes, and recurring revenue counts a year as a twelfth", async () => {
    const changes: Subscription[] = [];

    configure({}, { onSubscriptionChanged: (subscription) => { changes.push(subscription); } });

    const product = upsertProduct({ name: "Team" });
    const monthly = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const yearly = upsertPrice({ productId: product.id, amountCents: 48000, interval: PriceInterval.Year });
    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });
    const bob = upsertCustomer({ email: "bob@example.com", userId: U2 });

    const sub = { customerId: ada.id, priceId: monthly.id, status: SubscriptionStatus.Active, vendor: "testpay", vendorId: "sub_1" };

    await upsertSubscription(sub);
    await upsertSubscription(sub);
    await upsertSubscription({ customerId: bob.id, priceId: yearly.id, status: SubscriptionStatus.Active, vendor: "testpay", vendorId: "sub_2" });

    equal(changes.length, 2);
    equal(monthlyRecurringRevenue().monthlyCents, 9000);
    equal(monthlyRecurringRevenue().subscriptions, 2);

    await upsertSubscription({ ...sub, status: SubscriptionStatus.Canceled, canceledAt: new Date("2026-12-01T00:00:00Z") });

    equal(changes.length, 3);
    equal(changes[2].status, SubscriptionStatus.Canceled);
    equal(monthlyRecurringRevenue().monthlyCents, 4000);
  });

  test("a subscription stores its start, trial end, quantity and end, and every select returns them", async () => {
    configure();

    const product = upsertProduct({ name: "Team" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });
    const startedAt = new Date("2026-10-01T00:00:00Z");
    const trialEndsAt = new Date("2026-10-15T00:00:00Z");
    const endedAt = new Date("2026-12-15T00:00:00Z");

    const saved = await upsertSubscription({
      customerId: ada.id,
      priceId: price.id,
      status: SubscriptionStatus.Canceled,
      startedAt,
      trialEndsAt,
      quantity: 2,
      canceledAt: new Date("2026-11-20T00:00:00Z"),
      endedAt,
      vendor: "testpay",
      vendorId: "sub_1",
    });

    const rows = [
      saved,
      findSubscription(saved.id),
      findSubscriptionByVendorId("testpay", "sub_1"),
      listSubscriptions()[0],
    ];

    for (const row of rows) {
      equal(row?.startedAt, startedAt);
      equal(row?.trialEndsAt, trialEndsAt);
      equal(row?.quantity, 2);
      equal(row?.endedAt, endedAt);
    }
  });

  test("a new subscription given only a status started now, has quantity 1 and no other dates", async () => {
    configure();

    const before = Date.now();
    const ada = upsertCustomer({ email: "ada@example.com" });
    const saved = await upsertSubscription({ customerId: ada.id, status: SubscriptionStatus.Active });

    equal(saved.quantity, 1);
    equal(saved.startedAt.getTime() >= before - 1000, true);
    equal(saved.trialEndsAt, null);
    equal(saved.currentPeriodEndsAt, null);
    equal(saved.endedAt, null);
    equal(saved.vendor, null);
    equal(saved.vendorId, null);
  });

  test("upsertSubscription keeps the stored value of a field that is left out, and null clears a date", async () => {
    const changes: Subscription[] = [];

    configure({}, { onSubscriptionChanged: (subscription) => { changes.push(subscription); } });

    const ada = upsertCustomer({ email: "ada@example.com" });
    const startedAt = new Date("2026-10-01T00:00:00Z");
    const trialEndsAt = new Date("2026-10-15T00:00:00Z");
    const endedAt = new Date("2026-12-15T00:00:00Z");
    const named = { customerId: ada.id, status: SubscriptionStatus.Active, vendor: "testpay", vendorId: "sub_1" };

    await upsertSubscription({ ...named, startedAt, trialEndsAt, quantity: 3, endedAt });

    const kept = await upsertSubscription(named);

    equal(kept.startedAt, startedAt);
    equal(kept.trialEndsAt, trialEndsAt);
    equal(kept.quantity, 3);
    equal(kept.endedAt, endedAt);
    equal(changes.length, 1);

    const cleared = await upsertSubscription({ ...named, quantity: 4, endedAt: null });

    equal(cleared.quantity, 4);
    equal(cleared.endedAt, null);
    equal(cleared.startedAt, startedAt);
    equal(changes.length, 2);
  });

  test("recurring revenue multiplies a price by the subscription's quantity", async () => {
    configure({}, { authorize: () => true });

    const product = upsertProduct({ name: "Team" });
    const monthly = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const yearly = upsertPrice({ productId: product.id, amountCents: 48000, interval: PriceInterval.Year });
    const ada = upsertCustomer({ email: "ada@example.com" });
    const bob = upsertCustomer({ email: "bob@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: monthly.id, status: SubscriptionStatus.Active, quantity: 2 });

    equal(monthlyRecurringRevenue().monthlyCents, 10000);
    equal(monthlyRecurringRevenue().subscriptions, 1);
    equal(loadOverview(REQ, RES).revenue.monthlyCents, 10000);

    await upsertSubscription({ customerId: bob.id, priceId: yearly.id, status: SubscriptionStatus.Active, quantity: 2 });

    equal(monthlyRecurringRevenue().monthlyCents, 18000);
  });

  test("recurring revenue leaves out a trialing, a canceled and an ended subscription, and counts the trial on its own", async () => {
    configure({}, { authorize: () => true });

    const product = upsertProduct({ name: "Team" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const ada = upsertCustomer({ email: "ada@example.com" });
    const bob = upsertCustomer({ email: "bob@example.com" });
    const cy = upsertCustomer({ email: "cy@example.com" });
    const dee = upsertCustomer({ email: "dee@example.com" });
    const eve = upsertCustomer({ email: "eve@example.com" });
    const fay = upsertCustomer({ email: "fay@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: price.id, status: SubscriptionStatus.Active });
    await upsertSubscription({ customerId: bob.id, priceId: price.id, status: SubscriptionStatus.PastDue, quantity: 2 });

    equal(monthlyRecurringRevenue().monthlyCents, 15000);
    equal(monthlyRecurringRevenue().subscriptions, 2);
    equal(monthlyRecurringRevenue().trials, 0);

    const none = new OverviewPage({ data: loadOverview(REQ, RES), links: OVERVIEW_LINKS }).toHtml();

    equal(none.includes("2 paying subscriptions"), true);
    equal(none.includes("running"), false);

    /* A trial pays nothing yet. */
    await upsertSubscription({
      customerId: cy.id,
      priceId: price.id,
      status: SubscriptionStatus.Trialing,
      quantity: 3,
      trialEndsAt: new Date("2099-01-01T00:00:00Z"),
    });

    equal(monthlyRecurringRevenue().monthlyCents, 15000);
    equal(monthlyRecurringRevenue().subscriptions, 2);
    equal(monthlyRecurringRevenue().trials, 1);

    /* Neither does a canceled one, or an active one whose end has passed. */
    await upsertSubscription({ customerId: dee.id, priceId: price.id, status: SubscriptionStatus.Canceled });
    await upsertSubscription({
      customerId: eve.id,
      priceId: price.id,
      status: SubscriptionStatus.Active,
      startedAt: new Date("2019-01-01T00:00:00Z"),
      endedAt: new Date("2020-01-01T00:00:00Z"),
    });

    equal(monthlyRecurringRevenue().monthlyCents, 15000);
    equal(monthlyRecurringRevenue().subscriptions, 2);
    equal(monthlyRecurringRevenue().trials, 1);

    /* An end that is still ahead has not happened: the subscription pays. */
    await upsertSubscription({
      customerId: fay.id,
      priceId: price.id,
      status: SubscriptionStatus.Active,
      endedAt: new Date("2099-01-01T00:00:00Z"),
    });

    equal(monthlyRecurringRevenue().monthlyCents, 20000);
    equal(monthlyRecurringRevenue().subscriptions, 3);

    const page = new OverviewPage({ data: loadOverview(REQ, RES), links: OVERVIEW_LINKS }).toHtml();

    equal(page.includes("$200.00"), true);
    equal(page.includes("3 paying subscriptions"), true);
    equal(page.includes("1 trial running"), true);
  });

  test("the subscriptions page shows a quantity that is not 1 and the trial end of a trial", async () => {
    configure({}, { authorize: () => true });

    const product = upsertProduct({ name: "Team" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const ada = upsertCustomer({ email: "ada@example.com" });
    const bob = upsertCustomer({ email: "bob@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: price.id, status: SubscriptionStatus.Active });

    const one = new SubscriptionsPage({ data: loadSubscriptions(REQ, RES) }).toHtml();

    equal(one.includes("$50.00 per month"), true);
    equal(one.includes("× $50.00"), false);
    equal(one.includes("Trial ends"), false);

    await upsertSubscription({
      customerId: bob.id,
      priceId: price.id,
      status: SubscriptionStatus.Trialing,
      quantity: 2,
      trialEndsAt: new Date("2026-12-14T00:00:00Z"),
    });

    const two = new SubscriptionsPage({ data: loadSubscriptions(REQ, RES) }).toHtml();

    equal(two.includes("2 × $50.00 per month"), true);
    equal(two.includes("Trial ends Dec 14, 2026"), true);
  });

  test("monthlyRecurringRevenue adds only subscriptions priced in the currency option", async () => {
    configure({ currency: "USD" });

    const product = upsertProduct({ name: "Team" });
    const dollars = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const euros = upsertPrice({ productId: product.id, amountCents: 4000, currency: "EUR", interval: PriceInterval.Month });
    const ada = upsertCustomer({ email: "ada@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: dollars.id, status: SubscriptionStatus.Active });
    await upsertSubscription({ customerId: ada.id, priceId: euros.id, status: SubscriptionStatus.Active });
    await upsertSubscription({ customerId: ada.id, priceId: euros.id, status: SubscriptionStatus.Trialing });

    const revenue = monthlyRecurringRevenue();

    equal(revenue.currency, "USD");
    equal(revenue.monthlyCents, 5000);
    equal(revenue.subscriptions, 1);
    equal(revenue.trials, 0);

    configure({ currency: "EUR" });

    equal(monthlyRecurringRevenue().monthlyCents, 4000);
    equal(monthlyRecurringRevenue().trials, 1);
  });

  test("paymentsByMonth counts a payment in its UTC month when the database session has another time zone", async () => {
    configure();

    // 02:00 UTC on December 1 is 21:00 on November 30 in New York.
    db.query`set local time zone 'America/New_York'`;

    const early = new Date("2026-12-01T02:00:00Z");
    const payment = (await recordPayment({ ...PAID, occurredAt: early })).record;

    await recordRefund({ vendor: "testpay", vendorId: "re_1", paymentId: payment.id, amountCents: 1000, occurredAt: early });

    const months = paymentsByMonth(2, early);

    equal(months.map((each) => each.month), ["2026-11", "2026-12"]);
    equal(months[0].payments, 0);
    equal(months[0].refundedCents, 0);
    equal(months[1].payments, 1);
    equal(months[1].grossCents, 5000);
    equal(months[1].refundedCents, 1000);
  });

  test("paymentsByMonth has a row for every month, with zeros where nothing was paid", async () => {
    configure();

    const payment = (await recordPayment(PAID)).record;

    await recordPayment({ ...PAID, vendorId: "pay_2", occurredAt: new Date("2026-11-20T12:00:00Z") });
    await recordRefund({
      vendor: "testpay",
      vendorId: "re_1",
      paymentId: payment.id,
      amountCents: 1000,
      occurredAt: new Date("2026-12-02T12:00:00Z"),
    });

    const months = paymentsByMonth(3, new Date("2026-12-15T12:00:00Z"));

    equal(months.map((each) => each.month), ["2026-10", "2026-11", "2026-12"]);
    equal(months[0].grossCents, 0);
    equal(months[1].payments, 2);
    equal(months[1].grossCents, 10000);
    equal(months[1].netCents, 9650);
    equal(months[2].refundedCents, 1000);
  });

  /* Enumerations: every member is written and read back. */

  test("every subscription status is stored and read back", async () => {
    configure();

    const ada = upsertCustomer({ email: "ada@example.com" });

    for (const status of Object.values(SubscriptionStatus)) {
      const saved = await upsertSubscription({ customerId: ada.id, status });

      equal(saved.status, status);
      equal(findSubscription(saved.id).status, status);
    }

    equal(listSubscriptions(ada.id).length, 7);
  });

  test("every payout status is stored and read back", async () => {
    configure();

    for (const status of Object.values(PayoutStatus)) {
      const saved = (await recordPayout({ vendor: "testpay", vendorId: `po_${status}`, amountCents: 100, status })).record;

      equal(saved.status, status);
    }

    equal(listPayouts().length, 5);
  });

  test("a price keeps its interval, and a product is recurring once one of its prices has one", () => {
    configure();

    const product = upsertProduct({ name: "Team" });

    equal(product.kind, ProductKind.OneTime);
    equal(product.vendor, null);
    equal(product.vendorId, null);

    const once = upsertPrice({ productId: product.id, amountCents: 900 });

    equal(once.interval, null);
    equal(once.currency, "USD");
    equal(findProduct(product.id).kind, ProductKind.OneTime);

    const monthly = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const yearly = upsertPrice({ productId: product.id, amountCents: 48000, interval: PriceInterval.Year });

    equal(findPrice(monthly.id).interval, PriceInterval.Month);
    equal(findPrice(yearly.id).interval, PriceInterval.Year);
    equal(findProduct(product.id).kind, ProductKind.Recurring);
    equal(listProducts()[0].kind, ProductKind.Recurring);
  });

  test("a payment's state follows its refunds: succeeded, partiallyRefunded, refunded", async () => {
    configure();

    const payment = (await recordPayment(PAID)).record;

    equal(payment.state, PaymentState.Succeeded);
    equal(payment.refundedCents, 0);

    await recordRefund({ vendor: "testpay", vendorId: "re_1", paymentId: payment.id, amountCents: 1 });

    equal(findPayment(payment.id).state, PaymentState.PartiallyRefunded);

    await recordRefund({ vendor: "testpay", vendorId: "re_2", paymentId: payment.id, amountCents: 4999 });

    equal(findPayment(payment.id).state, PaymentState.Refunded);
    equal(findPayment(payment.id).refundedCents, 5000);
  });

  /* The one definition of recurring revenue. */

  test("monthlyCents is the price times the quantity, and a twelfth of that for a year", () => {
    equal(monthlyCents(5000, PriceInterval.Month), 5000);
    equal(monthlyCents(5000, PriceInterval.Month, 3), 15000);
    equal(monthlyCents(48000, PriceInterval.Year), 4000);
    equal(monthlyCents(10000, PriceInterval.Year, 2), 1667);
    equal(monthlyCents(5000, null, 2), 0);
  });

  test("recurringCents counts only a subscription that is paying and has not ended", () => {
    const at = new Date("2026-12-01T00:00:00Z");
    const terms = { amountCents: 5000, interval: PriceInterval.Month, quantity: 2 };

    equal(recurringCents({ ...terms, status: SubscriptionStatus.Active }, at), 10000);
    equal(recurringCents({ ...terms, status: SubscriptionStatus.PastDue }, at), 10000);
    equal(recurringCents({ ...terms, status: SubscriptionStatus.Trialing }, at), 0);
    equal(recurringCents({ ...terms, status: SubscriptionStatus.Incomplete }, at), 0);
    equal(recurringCents({ ...terms, status: SubscriptionStatus.Unpaid }, at), 0);
    equal(recurringCents({ ...terms, status: SubscriptionStatus.Paused }, at), 0);
    equal(recurringCents({ ...terms, status: SubscriptionStatus.Canceled }, at), 0);
    equal(recurringCents({ ...terms, status: SubscriptionStatus.Active, endedAt: new Date("2026-11-30T00:00:00Z") }, at), 0);
    equal(recurringCents({ ...terms, status: SubscriptionStatus.Active, endedAt: new Date("2026-12-02T00:00:00Z") }, at), 10000);
    equal(Object.values(SubscriptionStatus).filter(isPaying), [SubscriptionStatus.Active, SubscriptionStatus.PastDue]);
    equal(
      Object.values(SubscriptionStatus).filter(isRunning),
      [SubscriptionStatus.Trialing, SubscriptionStatus.Active, SubscriptionStatus.PastDue],
    );
  });

  test("monthlyRecurringRevenue is the sum of recurringCents over the subscriptions", async () => {
    configure();

    const product = upsertProduct({ name: "Team" });
    const yearly = upsertPrice({ productId: product.id, amountCents: 10000, interval: PriceInterval.Year });
    const ada = upsertCustomer({ email: "ada@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: yearly.id, status: SubscriptionStatus.Active, quantity: 2 });
    await upsertSubscription({ customerId: ada.id, priceId: yearly.id, status: SubscriptionStatus.Active });

    const each = listSubscriptions().map((subscription) => recurringCents(subscription));

    equal(each.sort(), [1667, 833]);
    equal(monthlyRecurringRevenue().monthlyCents, 2500);
  });

  /* References and derived values. */

  test("a payment's net is gross less fee, and a payment of a subscription takes the subscription's customer", async () => {
    configure();

    const ada = upsertCustomer({ email: "ada@example.com" });
    const sub = await upsertSubscription({ customerId: ada.id, status: SubscriptionStatus.Active });
    const payment = (await recordPayment({ ...PAID, subscriptionId: sub.id })).record;

    equal(payment.netCents, 4825);
    equal(payment.customerId, ada.id);
    equal(payment.subscriptionId, sub.id);
  });

  test("a payment with no description has null, and recurringCents of a row with no price is nothing", async () => {
    const bare = await recordPayment({ vendor: "testpay", vendorId: "pay_bare", grossCents: 100 });
    const empty = await recordPayment({ vendor: "testpay", vendorId: "pay_empty", grossCents: 100, description: "" });
    const terms = { status: SubscriptionStatus.Active, amountCents: null, interval: null, quantity: 1 };

    equal(bare.record.description, null);
    equal(empty.record.description, null);
    equal(recurringCents(terms), 0);
  });

  test("a customer with no email, name, user or vendor has null for each", () => {
    const customer = upsertCustomer({});

    equal(customer.email, null);
    equal(customer.name, null);
    equal(customer.userId, null);
    equal(customer.vendor, null);
    equal(customer.vendorId, null);
    equal(upsertCustomer({ email: "", name: "" }).email, null);
  });

  test("findCustomerByUserId finds the one customer of a user", () => {
    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });

    equal(findCustomerByUserId(U1)?.id, ada.id);
    equal(findCustomerByUserId(NOBODY), undefined);
    equal(upsertCustomer({ userId: U1, name: "Ada" }).id, ada.id);
  });

  /* What the database refuses. Each test ends with the refused statement,
     because a refused statement ends the test's transaction. */

  test("a subscription status outside the list is refused", async () => {
    const ada = upsertCustomer({ email: "ada@example.com" });
    const message = await thrown(() => upsertSubscription({ customerId: ada.id, status: "past_due" as SubscriptionStatus }));

    equal(message.includes("check constraint"), true);
  });

  test("a payout status outside the list is refused", async () => {
    const message = await thrown(() => recordPayout({
      vendor: "testpay",
      vendorId: "po_1",
      amountCents: 100,
      status: "in_transit" as PayoutStatus,
    }));

    equal(message.includes("check constraint"), true);
  });

  test("a price interval outside the list is refused", async () => {
    const product = upsertProduct({ name: "Team" });
    const message = await thrown(() => upsertPrice({ productId: product.id, amountCents: 100, interval: "week" as PriceInterval }));

    equal(message.includes("check constraint"), true);
  });

  test("a currency that is not three capitals is refused", async () => {
    const product = upsertProduct({ name: "Team" });
    const message = await thrown(() => upsertPrice({ productId: product.id, amountCents: 100, currency: "usd" }));

    equal(message.includes("check constraint"), true);
  });

  test("a vendor with no vendorId is refused", async () => {
    const message = await thrown(() => upsertProduct({ name: "Team", vendor: "testpay" }));

    equal(message.includes("check constraint"), true);
  });

  test("two rows with the same vendor and vendorId are refused, and rows with neither are not", async () => {
    const first = upsertCustomer({ email: "ada@example.com" });
    const second = upsertCustomer({ email: "bob@example.com" });

    equal(first.id === second.id, false);

    upsertCustomer({ id: first.id, vendor: "testpay", vendorId: "cus_1" });

    const message = await thrown(() => upsertCustomer({ id: second.id, vendor: "testpay", vendorId: "cus_1" }));

    equal(message.includes("unique"), true);
  });

  test("a second customer for the same user is refused", async () => {
    const bob = upsertCustomer({ email: "bob@example.com" });

    upsertCustomer({ email: "ada@example.com", userId: U1 });

    const message = await thrown(() => upsertCustomer({ id: bob.id, userId: U1 }));

    equal(message.includes("unique"), true);
  });

  test("a payment of a subscription that names another customer is refused", async () => {
    configure();

    const ada = upsertCustomer({ email: "ada@example.com" });
    const bob = upsertCustomer({ email: "bob@example.com" });
    const sub = await upsertSubscription({ customerId: ada.id, status: SubscriptionStatus.Active });
    const message = await thrown(() => recordPayment({ ...PAID, subscriptionId: sub.id, customerId: bob.id }));

    equal(message.includes("foreign key"), true);
  });

  test("a net amount cannot be written", async () => {
    const message = await thrown(() => db.query`
      insert into billing.payments (
        grossCents,
        feeCents,
        netCents,
        vendor,
        vendorId
      ) values (
        5000,
        175,
        5000,
        'testpay',
        'pay_net'
      )
    `);

    equal(message.includes("non-DEFAULT"), true);
  });

  test("a fee below zero is refused", async () => {
    configure();

    const message = await thrown(() => recordPayment({ ...PAID, feeCents: -1 }));

    equal(message.includes("check constraint"), true);
  });

  test("a refund of nothing is refused", async () => {
    configure();

    const payment = (await recordPayment(PAID)).record;
    const message = await thrown(() => recordRefund({ vendor: "testpay", vendorId: "re_0", paymentId: payment.id, amountCents: 0 }));

    equal(message.includes("check constraint"), true);
  });

  test("a subscription that ended before it started is refused", async () => {
    configure();

    const ada = upsertCustomer({ email: "ada@example.com" });

    const message = await thrown(() => upsertSubscription({
      customerId: ada.id,
      status: SubscriptionStatus.Canceled,
      startedAt: new Date("2026-10-01T00:00:00Z"),
      endedAt: new Date("2026-09-01T00:00:00Z"),
    }));

    equal(message.includes("check constraint"), true);
  });

  test("a customer with a subscription cannot be deleted", async () => {
    configure();

    const ada = upsertCustomer({ email: "ada@example.com" });

    await upsertSubscription({ customerId: ada.id, status: SubscriptionStatus.Active });

    const message = await thrown(() => db.query`
      delete from billing.customers
      where id = ${ada.id}
    `);

    equal(message.includes("foreign key"), true);
  });

  test("a payment with refunds cannot be deleted", async () => {
    configure();

    const payment = (await recordPayment(PAID)).record;

    await recordRefund({ vendor: "testpay", vendorId: "re_1", paymentId: payment.id, amountCents: 100 });

    const message = await thrown(() => db.query`
      delete from billing.payments
      where id = ${payment.id}
    `);

    equal(message.includes("foreign key"), true);
  });

  test("an event with no kind is refused", async () => {
    const message = await thrown(() => recordEvent("testpay", "evt_2", ""));

    equal(message.includes("check constraint"), true);
  });

  test("recordEvent is true the first time an event is seen", () => {
    equal(recordEvent("testpay", "evt_1", "charge.succeeded"), true);
    equal(recordEvent("testpay", "evt_1", "charge.succeeded"), false);
  });

  test("a page's load refuses when the app passed no authorize", () => {
    configure();

    let message = "";

    try {
      loadOverview(REQ, RES);
    } catch (error) {
      message = (error as Error).message;
    }

    equal(message.includes("authorize"), true);
  });

  test("a hook that refuses BillingAction.Read refuses every page's load and allows an import", async () => {
    configure({}, { authorize: refuse(BillingAction.Read) });

    equal(await refused(() => loadOverview(REQ, RES)), true);
    equal(await refused(() => loadPayments(REQ, RES)), true);
    equal(await refused(() => loadSubscriptions(REQ, RES)), true);
    equal(await refused(() => loadCustomers(REQ, RES)), true);
    equal(await refused(() => loadProducts(REQ, RES)), true);
    equal(await refused(() => loadPayouts(REQ, RES)), true);
    equal(await refused(() => loadCustomer(customerRequest("x"), RES)), true);
    equal(await refused(() => authorize(BillingAction.Import)), false);
  });

  test("a hook that refuses BillingAction.Import refuses an import and allows a page's load", async () => {
    configure({}, { authorize: refuse(BillingAction.Import) });

    equal(await refused(() => authorize(BillingAction.Import)), true);
    equal(await refused(() => loadOverview(REQ, RES)), false);
  });

  test("the overview page shows recurring revenue and links to the payments page the app names", async () => {
    configure({}, { authorize: () => true });

    const product = upsertProduct({ name: "Team" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const ada = upsertCustomer({ email: "ada@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: price.id, status: SubscriptionStatus.Active });
    await recordPayment({ ...PAID, customerId: ada.id });

    const page = new OverviewPage({ data: loadOverview(REQ, RES), links: OVERVIEW_LINKS }).toHtml();

    equal(page.includes("$50.00"), true);
    equal(page.includes("1 paying subscription"), true);
    equal(page.includes("href='/app/all-payments'"), true);
    equal(page.includes("ada@example.com"), true);
  });

  test("the payments page lists gross, fee and net", async () => {
    configure({}, { authorize: () => true });

    await recordPayment(PAID);

    const page = new PaymentsPage({ data: loadPayments(REQ, RES), links: { record: () => "" } }).toHtml();

    equal(page.includes("$50.00"), true);
    equal(page.includes("$1.75"), true);
    equal(page.includes("$48.25"), true);
  });

  test("the products page has a row for each price", () => {
    configure({}, { authorize: () => true });

    const product = upsertProduct({ name: "Team" });

    upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    upsertPrice({ productId: product.id, amountCents: 48000, interval: PriceInterval.Year });

    const page = new ProductsPage({ data: loadProducts(REQ, RES) }).toHtml();

    equal(page.includes("$50.00 per month"), true);
    equal(page.includes("$480.00 per year"), true);
  });

  test("the customers page links each customer's name to the address the app gives for their id", () => {
    configure({}, { authorize: () => true });

    const ada = upsertCustomer({ email: "ada@example.com", name: "Ada" });
    const page = new CustomersPage({
      data: loadCustomers(REQ, RES),
      links: { customer: (id) => `/app/people/${id}` },
    }).toHtml();

    equal(page.includes(`href='/app/people/${ada.id}'`), true);
  });

  test("the customer page's load returns the subscriptions, the payments and refunds newest first, and the totals", async () => {
    configure({}, { authorize: () => true });

    const product = upsertProduct({ name: "Team" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
    const ada = upsertCustomer({ email: "ada@example.com", name: "Ada" });
    const bob = upsertCustomer({ email: "bob@example.com" });

    await upsertSubscription({
      customerId: ada.id,
      priceId: price.id,
      status: SubscriptionStatus.Active,
      quantity: 2,
      startedAt: new Date("2026-10-20T00:00:00Z"),
      trialEndsAt: new Date("2026-11-03T00:00:00Z"),
    });
    await upsertSubscription({ customerId: bob.id, priceId: price.id, status: SubscriptionStatus.Active });

    const first = (await recordPayment({ ...PAID, customerId: ada.id })).record;

    await recordPayment({
      ...PAID,
      vendorId: "pay_2",
      customerId: ada.id,
      occurredAt: new Date("2026-12-03T12:00:00Z"),
    });
    await recordPayment({ ...PAID, vendorId: "pay_3", customerId: bob.id });
    await recordRefund({
      vendor: "testpay",
      vendorId: "re_1",
      paymentId: first.id,
      amountCents: 2000,
      feeRefundedCents: 70,
      occurredAt: new Date("2026-11-10T12:00:00Z"),
    });

    const data = loadCustomer(customerRequest(ada.id), RES);

    equal(data.title, "Ada");
    equal(data.customer.email, "ada@example.com");
    equal(data.since.toISOString(), "2026-10-20T00:00:00.000Z");
    equal(data.subscriptions.length, 1);
    equal(data.subscriptions[0].quantity, 2);
    equal(data.subscriptions[0].productName, "Team");
    equal(data.activity.map((each) => each.vendorId), ["pay_2", "re_1", "pay_1"]);
    equal(data.activity.map((each) => each.kind), [ActivityKind.Payment, ActivityKind.Refund, ActivityKind.Payment]);
    equal(data.activity.map((each) => each.state), [PaymentState.Succeeded, null, PaymentState.PartiallyRefunded]);
    equal(data.activity[0].netCents, 4825);
    equal(data.activity[1].grossCents, -2000);
    equal(data.activity[1].feeCents, -70);
    equal(data.activity[1].netCents, -1930);
    equal(data.lifetime, { paidCents: 10000, refundedCents: 2000, keptCents: 8000 });

    const page = new CustomerPage({ data, links: { customers: "/app/people" } }).toHtml();

    equal(page.includes("Customer since Oct 20, 2026"), true);
    equal(page.includes("Team, $50.00 per month"), true);
    equal(page.includes("Nov 3, 2026"), true);
    equal(page.includes("$100.00"), true);
    equal(page.includes("$80.00"), true);
    equal(page.includes("-$19.30"), true);
    equal(page.includes("href='/app/people'"), true);
  });

  test("the customer page's load of a customer with nothing shows empty lists and zero totals", () => {
    configure({}, { authorize: () => true });

    const cy = upsertCustomer({ email: "cy@example.com" });
    const data = loadCustomer(customerRequest(cy.id), RES);

    equal(data.title, "cy@example.com");
    equal(data.subscriptions, []);
    equal(data.activity, []);
    equal(data.lifetime, { paidCents: 0, refundedCents: 0, keptCents: 0 });
    equal(lifetimeOf([]).keptCents, 0);
  });

  test("the customer page's load throws a not-found error for an id no customer has", () => {
    configure({}, { authorize: () => true });

    const missing = ["019b0000-0000-7000-8000-000000000000", "not-an-id", ""];

    for (const id of missing) {
      let thrown: unknown;

      try {
        loadCustomer(customerRequest(id), RES);
      } catch (error) {
        thrown = error;
      }

      equal(thrown instanceof NotFoundError, true);
    }
  });
});
