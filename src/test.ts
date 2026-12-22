import { Request, test, equal } from "@elements/app";
import { authorize, configure } from "./configure";
import { BillingAction, Payment, Refund, Subscription } from "./models";
import {
  findCustomer,
  findSubscription,
  findSubscriptionByVendorId,
  listPayments,
  listPayouts,
  listRefunds,
  listSubscriptions,
  monthlyRecurringRevenue,
  paymentsByMonth,
  recordEvent,
  recordPayment,
  recordPayout,
  recordRefund,
  startCheckout,
  subscriptionOf,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";
import {
  customersPage,
  overviewPage,
  paymentsPage,
  payoutsPage,
  productsPage,
  subscriptionsPage,
} from "./pages";
import OverviewPage from "./pages/overview/template";
import PaymentsPage from "./pages/payments/template";
import ProductsPage from "./pages/products/template";
import SubscriptionsPage from "./pages/subscriptions/template";

/** An authorize hook that throws for one action and allows the others. */
function refuse(action: BillingAction): (asked: BillingAction) => void {
  return (asked) => {
    if (asked === action) {
      throw new Error("refused");
    }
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
    equal(seen[0].payment.status, "partially_refunded");
    equal(listRefunds(payment.id).length, 1);

    await recordRefund({ vendor: "testpay", vendorId: "re_2", paymentId: payment.id, amountCents: 3000 });

    equal(seen[1].payment.status, "refunded");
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
  });

  test("upsertCustomer keeps one row per vendor id and keeps the userId", () => {
    const first = upsertCustomer({ vendor: "testpay", vendorId: "cus_1", email: "ada@example.com", userId: "u1" });
    const second = upsertCustomer({ vendor: "testpay", vendorId: "cus_1", email: "ada@example.org" });

    equal(second.id, first.id);
    equal(second.email, "ada@example.org");
    equal(second.userId, "u1");
  });

  test("upsertCustomer with an id puts a vendor id on a customer the app made", () => {
    const made = upsertCustomer({ email: "ada@example.com", userId: "u1" });

    upsertCustomer({ id: made.id, vendor: "testpay", vendorId: "cus_9" });

    equal(findCustomer(made.id).vendorId, "cus_9");
    equal(findCustomer(made.id).email, "ada@example.com");
  });

  test("subscriptions report changes, and recurring revenue counts a year as a twelfth", async () => {
    const changes: Subscription[] = [];

    configure({}, { onSubscriptionChanged: (subscription) => { changes.push(subscription); } });

    const product = upsertProduct({ name: "Team", kind: "recurring" });
    const monthly = upsertPrice({ productId: product.id, amountCents: 5000, interval: "month" });
    const yearly = upsertPrice({ productId: product.id, amountCents: 48000, interval: "year" });
    const ada = upsertCustomer({ email: "ada@example.com", userId: "u1" });
    const bob = upsertCustomer({ email: "bob@example.com", userId: "u2" });

    const sub = { customerId: ada.id, priceId: monthly.id, status: "active", vendor: "testpay", vendorId: "sub_1" };

    await upsertSubscription(sub);
    await upsertSubscription(sub);
    await upsertSubscription({ customerId: bob.id, priceId: yearly.id, status: "active", vendor: "testpay", vendorId: "sub_2" });

    equal(changes.length, 2);
    equal(monthlyRecurringRevenue().monthlyCents, 9000);
    equal(monthlyRecurringRevenue().subscriptions, 2);
    equal(subscriptionOf("u1")?.status, "active");
    equal(subscriptionOf("nobody"), undefined);

    await upsertSubscription({ ...sub, status: "canceled", canceledAt: new Date("2026-12-01T00:00:00Z") });

    equal(changes.length, 3);
    equal(changes[2].status, "canceled");
    equal(monthlyRecurringRevenue().monthlyCents, 4000);
  });

  test("a subscription stores its start, trial end, quantity and end, and every select returns them", async () => {
    configure();

    const product = upsertProduct({ name: "Team", kind: "recurring" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: "month" });
    const ada = upsertCustomer({ email: "ada@example.com", userId: "u1" });
    const startedAt = new Date("2026-10-01T00:00:00Z");
    const trialEnd = new Date("2026-10-15T00:00:00Z");
    const endedAt = new Date("2026-12-15T00:00:00Z");

    const saved = await upsertSubscription({
      customerId: ada.id,
      priceId: price.id,
      status: "canceled",
      startedAt,
      trialEnd,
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
      subscriptionOf("u1"),
      listSubscriptions()[0],
    ];

    for (const row of rows) {
      equal(row?.startedAt, startedAt);
      equal(row?.trialEnd, trialEnd);
      equal(row?.quantity, 2);
      equal(row?.endedAt, endedAt);
    }
  });

  test("a new subscription with none of the four fields has quantity 1 and no dates", async () => {
    configure();

    const ada = upsertCustomer({ email: "ada@example.com" });
    const saved = await upsertSubscription({ customerId: ada.id, status: "active" });

    equal(saved.quantity, 1);
    equal(saved.startedAt, null);
    equal(saved.trialEnd, null);
    equal(saved.endedAt, null);
  });

  test("upsertSubscription keeps the stored value of a field that is left out, and null clears a date", async () => {
    const changes: Subscription[] = [];

    configure({}, { onSubscriptionChanged: (subscription) => { changes.push(subscription); } });

    const ada = upsertCustomer({ email: "ada@example.com" });
    const startedAt = new Date("2026-10-01T00:00:00Z");
    const trialEnd = new Date("2026-10-15T00:00:00Z");
    const endedAt = new Date("2026-12-15T00:00:00Z");
    const named = { customerId: ada.id, status: "active", vendor: "testpay", vendorId: "sub_1" };

    await upsertSubscription({ ...named, startedAt, trialEnd, quantity: 3, endedAt });

    const kept = await upsertSubscription(named);

    equal(kept.startedAt, startedAt);
    equal(kept.trialEnd, trialEnd);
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
    configure({}, { authorize: () => {} });

    const product = upsertProduct({ name: "Team", kind: "recurring" });
    const monthly = upsertPrice({ productId: product.id, amountCents: 5000, interval: "month" });
    const yearly = upsertPrice({ productId: product.id, amountCents: 48000, interval: "year" });
    const ada = upsertCustomer({ email: "ada@example.com" });
    const bob = upsertCustomer({ email: "bob@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: monthly.id, status: "active", quantity: 2 });

    equal(monthlyRecurringRevenue().monthlyCents, 10000);
    equal(monthlyRecurringRevenue().subscriptions, 1);
    equal(overviewPage({} as Request).revenue.monthlyCents, 10000);

    await upsertSubscription({ customerId: bob.id, priceId: yearly.id, status: "active", quantity: 2 });

    equal(monthlyRecurringRevenue().monthlyCents, 18000);
  });

  test("recurring revenue leaves out a trialing, a canceled and an ended subscription, and counts the trial on its own", async () => {
    configure({ path: "/money" }, { authorize: () => {} });

    const product = upsertProduct({ name: "Team", kind: "recurring" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: "month" });
    const ada = upsertCustomer({ email: "ada@example.com" });
    const bob = upsertCustomer({ email: "bob@example.com" });
    const cy = upsertCustomer({ email: "cy@example.com" });
    const dee = upsertCustomer({ email: "dee@example.com" });
    const eve = upsertCustomer({ email: "eve@example.com" });
    const fay = upsertCustomer({ email: "fay@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: price.id, status: "active" });
    await upsertSubscription({ customerId: bob.id, priceId: price.id, status: "past_due", quantity: 2 });

    equal(monthlyRecurringRevenue().monthlyCents, 15000);
    equal(monthlyRecurringRevenue().subscriptions, 2);
    equal(monthlyRecurringRevenue().trials, 0);

    const none = new OverviewPage({ data: overviewPage({} as Request) }).toHtml();

    equal(none.includes("2 paying subscriptions"), true);
    equal(none.includes("running"), false);

    /* A trial pays nothing yet. */
    await upsertSubscription({
      customerId: cy.id,
      priceId: price.id,
      status: "trialing",
      quantity: 3,
      trialEnd: new Date("2099-01-01T00:00:00Z"),
    });

    equal(monthlyRecurringRevenue().monthlyCents, 15000);
    equal(monthlyRecurringRevenue().subscriptions, 2);
    equal(monthlyRecurringRevenue().trials, 1);

    /* Neither does a canceled one, or an active one whose end has passed. */
    await upsertSubscription({ customerId: dee.id, priceId: price.id, status: "canceled" });
    await upsertSubscription({
      customerId: eve.id,
      priceId: price.id,
      status: "active",
      endedAt: new Date("2020-01-01T00:00:00Z"),
    });

    equal(monthlyRecurringRevenue().monthlyCents, 15000);
    equal(monthlyRecurringRevenue().subscriptions, 2);
    equal(monthlyRecurringRevenue().trials, 1);

    /* An end that is still ahead has not happened: the subscription pays. */
    await upsertSubscription({
      customerId: fay.id,
      priceId: price.id,
      status: "active",
      endedAt: new Date("2099-01-01T00:00:00Z"),
    });

    equal(monthlyRecurringRevenue().monthlyCents, 20000);
    equal(monthlyRecurringRevenue().subscriptions, 3);

    const page = new OverviewPage({ data: overviewPage({} as Request) }).toHtml();

    equal(page.includes("$200.00"), true);
    equal(page.includes("3 paying subscriptions"), true);
    equal(page.includes("1 trial running"), true);
  });

  test("the subscriptions page shows a quantity that is not 1 and the trial end of a trial", async () => {
    configure({}, { authorize: () => {} });

    const product = upsertProduct({ name: "Team", kind: "recurring" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: "month" });
    const ada = upsertCustomer({ email: "ada@example.com" });
    const bob = upsertCustomer({ email: "bob@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: price.id, status: "active" });

    const one = new SubscriptionsPage({ data: subscriptionsPage({} as Request) }).toHtml();

    equal(one.includes("$50.00 per month"), true);
    equal(one.includes("× $50.00"), false);
    equal(one.includes("Trial ends"), false);

    await upsertSubscription({
      customerId: bob.id,
      priceId: price.id,
      status: "trialing",
      quantity: 2,
      trialEnd: new Date("2026-12-14T00:00:00Z"),
    });

    const two = new SubscriptionsPage({ data: subscriptionsPage({} as Request) }).toHtml();

    equal(two.includes("2 × $50.00 per month"), true);
    equal(two.includes("Trial ends Dec 14, 2026"), true);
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

  test("recordEvent is true the first time an event is seen", () => {
    equal(recordEvent("testpay", "evt_1", "charge.succeeded"), true);
    equal(recordEvent("testpay", "evt_1", "charge.succeeded"), false);
  });

  test("startCheckout gives the checkout hook the price, product and customer", async () => {
    configure({}, {
      checkout: async (request) => {
        return `https://pay.example.com/${request.product.name}/${request.price.amountCents}/${request.customer.userId}`;
      },
    });

    const product = upsertProduct({ name: "Team", kind: "recurring" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: "month" });

    equal(
      await startCheckout(price.id, { userId: "u1", email: "ada@example.com" }),
      "https://pay.example.com/Team/5000/u1",
    );
  });

  test("a page function refuses when the app passed no authorize", () => {
    configure();

    let message = "";

    try {
      overviewPage({} as Request);
    } catch (error) {
      message = (error as Error).message;
    }

    equal(message.includes("authorize"), true);
  });

  test("a hook that refuses BillingAction.Read refuses every page function and allows an import", async () => {
    configure({}, { authorize: refuse(BillingAction.Read) });

    const req = {} as Request;

    equal(await refused(() => overviewPage(req)), true);
    equal(await refused(() => paymentsPage(req)), true);
    equal(await refused(() => subscriptionsPage(req)), true);
    equal(await refused(() => customersPage(req)), true);
    equal(await refused(() => productsPage(req)), true);
    equal(await refused(() => payoutsPage(req)), true);
    equal(await refused(() => authorize(BillingAction.Import)), false);
  });

  test("a hook that refuses BillingAction.Import refuses an import and allows a page function", async () => {
    configure({}, { authorize: refuse(BillingAction.Import) });

    equal(await refused(() => authorize(BillingAction.Import)), true);
    equal(await refused(() => overviewPage({} as Request)), false);
  });

  test("the overview page shows recurring revenue and links under the mount path", async () => {
    configure({ path: "/money" }, { authorize: () => {} });

    const product = upsertProduct({ name: "Team", kind: "recurring" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: "month" });
    const ada = upsertCustomer({ email: "ada@example.com" });

    await upsertSubscription({ customerId: ada.id, priceId: price.id, status: "active" });
    await recordPayment({ ...PAID, customerId: ada.id });

    const page = new OverviewPage({ data: overviewPage({} as Request) }).toHtml();

    equal(page.includes("$50.00"), true);
    equal(page.includes("1 paying subscription"), true);
    equal(page.includes("href='/money/payments'"), true);
    equal(page.includes("ada@example.com"), true);
  });

  test("the payments page lists gross, fee and net", async () => {
    configure({}, { authorize: () => {} });

    await recordPayment(PAID);

    const page = new PaymentsPage({ data: paymentsPage({} as Request) }).toHtml();

    equal(page.includes("$50.00"), true);
    equal(page.includes("$1.75"), true);
    equal(page.includes("$48.25"), true);
  });

  test("the products page has a row for each price", () => {
    configure({}, { authorize: () => {} });

    const product = upsertProduct({ name: "Team", kind: "recurring" });

    upsertPrice({ productId: product.id, amountCents: 5000, interval: "month" });
    upsertPrice({ productId: product.id, amountCents: 48000, interval: "year" });

    const page = new ProductsPage({ data: productsPage({} as Request) }).toHtml();

    equal(page.includes("$50.00 per month"), true);
    equal(page.includes("$480.00 per year"), true);
  });
});
