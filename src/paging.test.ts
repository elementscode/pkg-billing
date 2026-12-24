import { Request, Response, session, test, equal } from "@elements/app";
import { BillingHooks, BillingOptions, configure as setHooks } from "./configure";
import { PaymentState, PayoutStatus, PriceInterval, SubscriptionStatus } from "./models";
import {
  PAGE_SIZE,
  listCustomers,
  listPayments,
  listPayouts,
  listSubscriptions,
  pageCustomers,
  pagePayments,
  pagePayouts,
  pageSubscriptions,
  recordPayment,
  recordPayout,
  recordRefund,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";
import loadCustomers from "./pages/customers";
import loadPayments from "./pages/payments";
import { Payments as PaymentsPage } from "./pages/payments/template";
import loadPayouts from "./pages/payouts";
import loadSubscriptions from "./pages/subscriptions";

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

/** A request with a query, as a list page's load reads it. */
function asking(query: Record<string, string | string[]>): Request {
  return { query } as unknown as Request;
}

/* Every row these tests add has this word in what a search reads, so a
   search for it keeps the test's rows and none another file committed. */
const MARK = "pagingtest";

/* One moment many rows share, so the order within it is decided by the id. */
const SAME_MOMENT = new Date("2026-11-03T12:00:00Z");

interface Row {
  id: string;
}

/**
 * Reads every page of a list, the first to the last, and returns the ids
 * in the order the pages gave them.
 */
async function everyPage(pages: number, read: (page: number) => Row[] | Promise<Row[]>): Promise<string[]> {
  const ids: string[] = [];

  for (let page = 1; page <= pages; page += 1) {
    ids.push(...(await read(page)).map((row) => row.id));
  }

  return ids;
}

function ids(rows: Row[]): string[] {
  return rows.map((row) => row.id);
}

/** Sixty payments of two customers. Forty are at one moment and every third is refunded. */
async function sixtyPayments(): Promise<void> {
  const ada = upsertCustomer({ email: `ada@${MARK}.example`, name: "Ada" });
  const bob = upsertCustomer({ email: `bob@${MARK}.example`, name: "Bob" });

  for (let n = 0; n < 60; n += 1) {
    const payment = (await recordPayment({
      vendor: MARK,
      vendorId: `pay_${n}`,
      customerId: n % 2 === 0 ? ada.id : bob.id,
      occurredAt: n < 40 ? SAME_MOMENT : new Date(SAME_MOMENT.getTime() + n * 60_000),
      grossCents: 5000,
      feeCents: 175,
      description: n % 4 === 0 ? "Team plan, yearly" : "Team plan",
    })).record;

    if (n % 3 === 0) {
      await recordRefund({ vendor: MARK, vendorId: `re_${n}`, paymentId: payment.id, amountCents: 5000 });
    }
  }
}

test("billing paging", () => {
  test("the pages of payments hold every payment once, in the order of the whole list", async () => {
    configure();
    await sixtyPayments();

    const first = pagePayments({ text: MARK });

    equal(first.total, 60);
    equal(first.pages, 3);
    equal(first.page, 1);
    equal(first.payments.length, PAGE_SIZE);

    const paged = await everyPage(first.pages, (page) => pagePayments({ text: MARK, page }).payments);
    const whole = ids(listPayments().filter((payment) => payment.vendor === MARK));

    equal(new Set(paged).size, 60);
    equal(paged, whole);
  });

  test("a page of payments is the same rows each time it is read", async () => {
    configure();
    await sixtyPayments();

    equal(ids(pagePayments({ text: MARK, page: 2 }).payments), ids(pagePayments({ text: MARK, page: 2 }).payments));
  });

  test("a page after the last page of payments is the last page", async () => {
    configure();
    await sixtyPayments();

    const beyond = pagePayments({ text: MARK, page: 99 });

    equal(beyond.page, 3);
    equal(beyond.payments.length, 10);
    equal(pagePayments({ text: MARK, page: 0 }).page, 1);
  });

  test("the search and the state of a payment filter combine, and the total is of every match", async () => {
    configure();
    await sixtyPayments();

    // Every third payment is refunded: 20 of 60. Ada has the even ones, so 10 of the 20.
    equal(pagePayments({ text: MARK, state: PaymentState.Refunded }).total, 20);
    equal(pagePayments({ text: MARK, state: PaymentState.Succeeded }).total, 40);
    equal(pagePayments({ text: `ada@${MARK}` }).total, 30);
    equal(pagePayments({ text: `ada@${MARK}`, state: PaymentState.Refunded }).total, 10);
    equal(pagePayments({ text: `ada@${MARK}`, state: PaymentState.PartiallyRefunded }).total, 0);

    const refunded = pagePayments({ text: `ada@${MARK}`, state: PaymentState.Refunded }).payments;

    equal(refunded.every((payment) => payment.state === PaymentState.Refunded), true);
    equal(refunded.every((payment) => payment.customerEmail === `ada@${MARK}.example`), true);
  });

  test("a payment is found by its description and its vendor id, in any case", async () => {
    configure();
    await sixtyPayments();

    equal(pagePayments({ text: "PAY_59" }).total, 1);
    equal(pagePayments({ text: "pay_5" }).payments.every((payment) => payment.vendorId.startsWith("pay_5")), true);
    equal(pagePayments({ text: `ada@${MARK}` }).total + pagePayments({ text: `bob@${MARK}` }).total, 60);
  });

  test("a search reads % and _ as themselves", async () => {
    configure();

    const ada = upsertCustomer({ email: `ada@${MARK}.example` });

    await recordPayment({ vendor: MARK, vendorId: "pay_a", customerId: ada.id, grossCents: 100, feeCents: 0, description: "50% off" });
    await recordPayment({ vendor: MARK, vendorId: "pay_b", customerId: ada.id, grossCents: 100, feeCents: 0, description: "50 off" });

    equal(pagePayments({ text: "50% off" }).total, 1);
    equal(pagePayments({ text: "50_ off" }).total, 0);
  });

  test("the pages of subscriptions hold every subscription once, and the search and status combine", async () => {
    configure();

    const team = upsertProduct({ name: `Team ${MARK}` });
    const solo = upsertProduct({ name: `Solo ${MARK}` });
    const teamPrice = upsertPrice({ productId: team.id, amountCents: 5000, interval: PriceInterval.Month });
    const soloPrice = upsertPrice({ productId: solo.id, amountCents: 1000, interval: PriceInterval.Month });
    const ada = upsertCustomer({ email: `ada@${MARK}.example` });

    for (let n = 0; n < 60; n += 1) {
      await upsertSubscription({
        customerId: ada.id,
        priceId: n % 2 === 0 ? teamPrice.id : soloPrice.id,
        status: n % 3 === 0 ? SubscriptionStatus.Canceled : SubscriptionStatus.Active,
        startedAt: SAME_MOMENT,
      });
    }

    const first = pageSubscriptions({ text: MARK });

    equal(first.total, 60);
    equal(first.pages, 3);

    const paged = await everyPage(first.pages, (page) => pageSubscriptions({ text: MARK, page }).subscriptions);

    equal(new Set(paged).size, 60);
    equal(paged, ids(listSubscriptions(ada.id)));
    equal(ids(pageSubscriptions({ text: MARK, page: 3 }).subscriptions), paged.slice(50));

    equal(pageSubscriptions({ text: `Team ${MARK}` }).total, 30);
    equal(pageSubscriptions({ text: MARK, status: SubscriptionStatus.Canceled }).total, 20);
    equal(pageSubscriptions({ text: `Team ${MARK}`, status: SubscriptionStatus.Canceled }).total, 10);
    equal(pageSubscriptions({ text: `Team ${MARK}`, status: SubscriptionStatus.Trialing }).total, 0);
  });

  test("the pages of customers hold every customer once when many have paid the same sum", async () => {
    configure();

    for (let n = 0; n < 60; n += 1) {
      const customer = upsertCustomer({ email: `c${String(n).padStart(2, "0")}@${MARK}.example`, name: n % 2 === 0 ? "Even" : "Odd" });

      // Twenty customers paid the same sum, and forty paid nothing.
      if (n % 3 === 0) {
        await recordPayment({ vendor: MARK, vendorId: `pay_${n}`, customerId: customer.id, grossCents: 5000, feeCents: 0 });
      }
    }

    const first = pageCustomers({ text: MARK });

    equal(first.total, 60);
    equal(first.pages, 3);
    equal(first.customers[0].grossCents, 5000);

    const paged = await everyPage(first.pages, (page) => pageCustomers({ text: MARK, page }).customers);
    const whole = ids(listCustomers().filter((customer) => (customer.email ?? "").includes(MARK)));

    equal(new Set(paged).size, 60);
    equal(paged, whole);
    equal(ids(pageCustomers({ text: MARK, page: 2 }).customers), paged.slice(25, 50));

    equal(pageCustomers({ text: `c0` }).total >= 10, true);
    equal(pageCustomers({ text: `c07@${MARK}` }).total, 1);
    equal(pageCustomers({ text: `c07@${MARK}` }).customers[0].name, "Odd");
  });

  test("the pages of payouts hold every payout once, and the status is kept", async () => {
    configure();

    for (let n = 0; n < 60; n += 1) {
      await recordPayout({
        vendor: MARK,
        vendorId: `po_${n}`,
        occurredAt: SAME_MOMENT,
        amountCents: 100 + n,
        status: n % 3 === 0 ? PayoutStatus.InTransit : PayoutStatus.Paid,
      });
    }

    const first = pagePayouts();
    const whole = ids(listPayouts());

    equal(first.total, whole.length);

    const paged = await everyPage(first.pages, (page) => pagePayouts({ page }).payouts);

    equal(new Set(paged).size, whole.length);
    equal(paged, whole);

    const inTransit = pagePayouts({ status: PayoutStatus.InTransit });
    const mine = inTransit.payouts.filter((payout) => payout.vendor === MARK);

    equal(inTransit.payouts.every((payout) => payout.status === PayoutStatus.InTransit), true);
    equal(mine.length, 20);
  });

  test("a list page's load reads the search, the status and the page from the query", async () => {
    configure({}, { authorize: () => true });
    await sixtyPayments();

    const data = loadPayments(asking({ q: ` ${MARK} `, status: "succeeded", page: "2" }), RES);

    equal(data.text, MARK);
    equal(data.state, PaymentState.Succeeded);
    equal(data.total, 40);
    equal(data.page, 2);
    equal(data.pages, 2);
    equal(data.payments.length, 15);

    const links = { record: (id: string) => `/books/entries/${id}` };
    const page = new PaymentsPage({ data, links }).toHtml();

    // A page of the list is a query on the address the browser is at.
    equal(page.includes(`href='?q=${MARK}&amp;status=succeeded&amp;page=1'`), true);
    equal(page.includes("40 payments"), true);
    equal(page.includes("/books/entries/"), false);

    // An app that links each payment to a record of its own sets the column's heading and the records.
    const first = data.payments[0].id;
    const linked = new PaymentsPage({
      data: { ...data, recordsLabel: "Entry", records: { [first]: { id: "entry-1", text: "E-0001" } } },
      links,
    }).toHtml();

    equal(linked.includes(">Entry<"), true);
    equal(linked.includes("href='/books/entries/entry-1'"), true);
    equal(linked.includes(">E-0001<"), true);
    equal(linked.split("/books/entries/").length, 2);

    // A status no payment has is every status, and a page that is not a number is the first.
    const loose = loadPayments(asking({ q: MARK, status: "nonsense", page: "x" }), RES);

    equal(loose.state, "");
    equal(loose.total, 60);
    equal(loose.page, 1);
  });

  test("a search that matches nothing says so, and a list with no rows keeps its first message", async () => {
    configure({}, { authorize: () => true });
    await sixtyPayments();

    const none = new PaymentsPage({
      data: loadPayments(asking({ q: "no such payment anywhere" }), RES),
      links: { record: () => "" },
    }).toHtml();

    equal(none.includes("No payments match."), true);
    equal(none.includes("0 payments"), true);
  });

  test("the other list pages read their query too", async () => {
    configure({}, { authorize: () => true });

    const ada = upsertCustomer({ email: `ada@${MARK}.example` });

    await upsertSubscription({ customerId: ada.id, status: SubscriptionStatus.Active });
    await upsertSubscription({ customerId: ada.id, status: SubscriptionStatus.Canceled });
    await recordPayout({ vendor: MARK, vendorId: "po_1", amountCents: 100, status: PayoutStatus.Failed });

    equal(loadCustomers(asking({ q: `ada@${MARK}` }), RES).total, 1);
    equal(loadSubscriptions(asking({ q: MARK, status: "canceled" }), RES).total, 1);
    equal(loadSubscriptions(asking({ q: MARK }), RES).total, 2);

    const failed = loadPayouts(asking({ status: "failed" }), RES);

    equal(failed.status, PayoutStatus.Failed);
    equal(failed.payouts.some((payout) => payout.vendorId === "po_1"), true);
  });
});
