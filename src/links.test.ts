import { Request, Response, session, test, equal } from "@elements/app";
import { BillingHooks, BillingOptions, configure as setHooks } from "./configure";
import loadCustomer from "./pages/customer";
import { Customer as CustomerPage } from "./pages/customer/template";
import loadCustomers from "./pages/customers";
import { Customers as CustomersPage } from "./pages/customers/template";
import loadOverview from "./pages/overview";
import { Overview as OverviewPage } from "./pages/overview/template";
import loadPayments from "./pages/payments";
import { Payments as PaymentsPage } from "./pages/payments/template";
import loadPayouts from "./pages/payouts";
import { Payouts as PayoutsPage } from "./pages/payouts/template";
import loadProducts from "./pages/products";
import { Products as ProductsPage } from "./pages/products/template";
import loadSubscriptions from "./pages/subscriptions";
import { Subscriptions as SubscriptionsPage } from "./pages/subscriptions/template";
import { recordPayment, recordPayout, upsertCustomer } from "./services";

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

/* Every row these tests add has this word in what a search reads. */
const MARK = "linkstest";

/** A request with a query and an id, as a page's load reads them. */
function asking(query: Record<string, string>, id = ""): Request {
  return { query, params: { id } } as unknown as Request;
}

/** The value of every href in a page's HTML, in the page's order. */
function hrefsOf(page: string): string[] {
  return [...page.matchAll(/href=(['"])(.*?)\1/g)].map((found) => found[2]);
}

/**
 * The links of a page that are not a query on the address the browser is
 * at and not the address of another site: the links to a page of the app.
 */
function appLinks(page: string): string[] {
  return hrefsOf(page).filter((href) => !href.startsWith("?") && !/^https?:/.test(href));
}

/* Thirty-one payments and payouts, so each list has a second page and its links to the pages. */
async function manyRows(customerId: string): Promise<void> {
  for (let n = 0; n < 31; n += 1) {
    await recordPayment({
      vendor: MARK,
      vendorId: `${MARK}_pay_${n}`,
      customerId,
      grossCents: 1000,
      feeCents: 50,
      description: MARK,
    });
    await recordPayout({ vendor: MARK, vendorId: `${MARK}_po_${n}`, amountCents: 900 });
  }
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("billing links", () => {
  test("every link of a billing page to a page of the app comes from the page's links", async () => {
    configure({}, { authorize: () => true });

    const ada = upsertCustomer({ email: `ada@${MARK}.example`, name: "Ada" });

    await manyRows(ada.id);

    const overview = new OverviewPage({
      data: loadOverview(asking({}), RES),
      links: { payments: "/x-payments" },
    }).toHtml();

    equal(appLinks(overview), ["/x-payments"]);

    const customersData = loadCustomers(asking({ q: MARK }), RES);
    const customers = new CustomersPage({
      data: customersData,
      links: { customer: (id) => `/x-customer/${id}` },
    }).toHtml();

    equal(appLinks(customers), customersData.customers.map((customer) => `/x-customer/${customer.id}`));
    equal(appLinks(customers).includes(`/x-customer/${ada.id}`), true);

    const customer = new CustomerPage({
      data: loadCustomer(asking({}, ada.id), RES),
      links: { customers: "/x-customers" },
    }).toHtml();

    equal(appLinks(customer), ["/x-customers"]);

    const paymentsData = loadPayments(asking({ q: MARK }), RES);
    const paid = paymentsData.payments[0].id;
    const payments = new PaymentsPage({
      data: { ...paymentsData, recordsLabel: "Entry", records: { [paid]: { id: "e1", text: "E-0001" } } },
      links: { record: (id) => `/x-record/${id}` },
    }).toHtml();

    equal(paymentsData.pages > 1, true);
    equal(appLinks(payments), ["/x-record/e1"]);
    equal(hrefsOf(payments).includes(`?q=${MARK}&amp;page=2`), true);

    const payoutsData = loadPayouts(asking({}), RES);
    const sent = payoutsData.payouts[0].id;
    const payouts = new PayoutsPage({
      data: { ...payoutsData, recordsLabel: "Entry", records: { [sent]: { id: "e2", text: "E-0002" } } },
      links: { record: (id) => `/x-record/${id}` },
    }).toHtml();

    equal(payoutsData.pages > 1, true);
    equal(appLinks(payouts), ["/x-record/e2"]);
    equal(hrefsOf(payouts).includes("?page=2"), true);

    // The subscriptions and products pages take no links, and link to no page of the app.
    equal(appLinks(new SubscriptionsPage({ data: loadSubscriptions(asking({}), RES) }).toHtml()), []);
    equal(appLinks(new ProductsPage({ data: loadProducts(asking({}), RES) }).toHtml()), []);
  });

  test("a link the app passes as null is the same text with no link", async () => {
    configure({}, { authorize: () => true });

    const grace = upsertCustomer({ email: `grace@${MARK}null.example`, name: "Grace Nulltest" });
    const payment = await recordPayment({
      vendor: MARK,
      vendorId: `${MARK}_null_pay`,
      customerId: grace.id,
      grossCents: 1000,
      feeCents: 50,
      description: `${MARK}null`,
    });

    await recordPayout({ vendor: MARK, vendorId: `${MARK}_null_po`, amountCents: 900 });

    const customers = new CustomersPage({
      data: loadCustomers(asking({ q: `${MARK}null` }), RES),
      links: { customer: null },
    }).toHtml();

    equal(customers.includes("<span>Grace Nulltest</span>"), true);
    equal(appLinks(customers), []);

    const customer = new CustomerPage({
      data: loadCustomer(asking({}, grace.id), RES),
      links: { customers: null },
    }).toHtml();

    equal(customer.includes("Grace Nulltest"), true);
    equal(customer.includes("page-header-back"), false);
    equal(appLinks(customer), []);

    const payments = new PaymentsPage({
      data: {
        ...loadPayments(asking({ q: `${MARK}null` }), RES),
        recordsLabel: "Entry",
        records: { [payment.record.id]: { id: "e1", text: "E-0001" } },
      },
      links: { record: null },
    }).toHtml();

    equal(/<span[^>]*>E-0001<\/span>/.test(payments), true);
    equal(appLinks(payments), []);

    const payoutsData = loadPayouts(asking({}), RES);
    const payouts = new PayoutsPage({
      data: {
        ...payoutsData,
        recordsLabel: "Entry",
        records: { [payoutsData.payouts[0].id]: { id: "e2", text: "E-0002" } },
      },
      links: { record: null },
    }).toHtml();

    equal(/<span[^>]*>E-0002<\/span>/.test(payouts), true);
    equal(appLinks(payouts), []);
  });

  test("a filter form of a list page names no address, so it asks the page the browser is at", () => {
    configure({}, { authorize: () => true });

    const pages = [
      new CustomersPage({ data: loadCustomers(asking({}), RES), links: { customer: null } }).toHtml(),
      new PaymentsPage({ data: loadPayments(asking({}), RES), links: { record: null } }).toHtml(),
      new PayoutsPage({ data: loadPayouts(asking({}), RES), links: { record: null } }).toHtml(),
      new SubscriptionsPage({ data: loadSubscriptions(asking({}), RES) }).toHtml(),
    ];

    for (const page of pages) {
      equal(page.includes("<form"), true);
      equal(page.includes("action="), false);
    }
  });
});
