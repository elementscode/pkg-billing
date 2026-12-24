import { AuthError, Request, Response, db, equal, session, test } from "@elements/app";
import { addPrice, saveProduct, setPriceActive } from "./catalog";
import { authorize, authorizeAsync, configure } from "./configure";
import * as api from "./index";
import { BillingAction, PriceInterval, SubscriptionStatus } from "./models";
import loadCustomer from "./pages/customer";
import loadCustomers from "./pages/customers";
import loadMySubscription from "./pages/my-subscription";
import loadOverview from "./pages/overview";
import loadPayments from "./pages/payments";
import loadPayouts from "./pages/payouts";
import loadPlans from "./pages/plans";
import loadProducts from "./pages/products";
import loadSubscribe from "./pages/subscribe";
import loadSubscriptions from "./pages/subscriptions";
import loadTestCheckout from "./pages/test-checkout";
import {
  cancelSubscription,
  resumeSubscription,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";
import {
  cancelOwnSubscription,
  manageAtVendor,
  payTestCheckout,
  resumeOwnSubscription,
  startCheckout,
  switchPlan,
} from "./subscribe";

const RES = {} as Response;

/* One of the app's users, who has a subscription. */
const U1 = "019b0000-0000-7000-8000-0000000000e1";

/* The rows the calls of the test name: a price that is sold, a customer and their subscription. */
interface Rows {
  productId: string;
  priceId: string;
  customerId: string;
  subscriptionId: string;
}

/* How many times the authorize hook was called. */
let asked = 0;

/*
 * An app whose authorize hook allows everything. user is the answer of its
 * currentUserId hook, which an app reads from the session.
 */
function allowEverything(user: string | null): void {
  asked = 0;

  configure({}, {
    authorize: () => {
      asked += 1;

      return true;
    },
    currentUserId: () => user,
  });
}

async function rows(): Promise<Rows> {
  const product = upsertProduct({ name: "Team" });
  const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
  const customer = upsertCustomer({ userId: U1, email: "ada@example.com" });

  const subscription = await upsertSubscription({
    customerId: customer.id,
    priceId: price.id,
    status: SubscriptionStatus.Active,
    startedAt: new Date(),
  });

  return { productId: product.id, priceId: price.id, customerId: customer.id, subscriptionId: subscription.id };
}

/* A request with an id, as a page's load reads it. */
function asking(id: string): Request {
  return { params: { id }, query: {} } as unknown as Request;
}

/* The class of what the call throws, or null when it throws nothing. */
async function thrownClass(call: () => unknown): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return (error as Error).constructor;
  }

  return null;
}

/* Every row of billing's tables as text, to see that nothing was written. */
function everything(): string {
  const found = db.query<{ rows: string }>`
    select
      (select coalesce(jsonb_agg(to_jsonb(each) order by each.id), '[]') from billing.products each)::text
      || (select coalesce(jsonb_agg(to_jsonb(each) order by each.id), '[]') from billing.prices each)::text
      || (select coalesce(jsonb_agg(to_jsonb(each) order by each.id), '[]') from billing.customers each)::text
      || (select coalesce(jsonb_agg(to_jsonb(each) order by each.id), '[]') from billing.subscriptions each)::text
      || (select coalesce(jsonb_agg(to_jsonb(each) order by each.id), '[]') from billing.payments each)::text
      as rows
  `.firstOrThrow();

  return found.rows;
}

/*
 * Every page of billing by its folder under src/pages, with its load. A
 * new page is added here by hand: a test cannot list a folder. The two
 * pages in PUBLIC_PAGES are open to a visitor on purpose, and every other
 * page refuses a request with no signed-in user.
 */
function pages(made: Rows): Record<string, () => unknown> {
  return {
    customer: () => loadCustomer(asking(made.customerId), RES),
    customers: () => loadCustomers(asking(""), RES),
    "my-subscription": () => loadMySubscription(asking(""), RES),
    overview: () => loadOverview(asking(""), RES),
    payments: () => loadPayments(asking(""), RES),
    payouts: () => loadPayouts(asking(""), RES),
    plans: () => loadPlans(asking(""), RES),
    products: () => loadProducts(asking(""), RES),
    subscribe: () => loadSubscribe(asking(made.priceId), RES),
    subscriptions: () => loadSubscriptions(asking(""), RES),
    "test-checkout": () => loadTestCheckout(asking(made.priceId), RES),
  };
}

/*
 * The pages a visitor opens before signing in. The plans page shows the
 * products and prices that are sold. The subscribe page shows a visitor one
 * price and a button that leads to sign in.
 */
const PUBLIC_PAGES = ["plans", "subscribe"];

/*
 * Every exported function that checks access, by name, with a call of it:
 * the `@rpc` functions, and the two server functions that call `authorize`.
 */
function checked(made: Rows): Record<string, () => unknown> {
  return {
    addPrice: () => addPrice({ productId: made.productId, amount: "1", interval: PriceInterval.Month }),
    authorizeAsync: () => authorizeAsync(BillingAction.Read),
    cancelOwnSubscription: () => cancelOwnSubscription(),
    cancelSubscription: () => cancelSubscription(made.subscriptionId, { at: "now" }),
    manageAtVendor: () => manageAtVendor(),
    payTestCheckout: () => payTestCheckout(made.priceId),
    resumeOwnSubscription: () => resumeOwnSubscription(),
    resumeSubscription: () => resumeSubscription(made.subscriptionId),
    saveProduct: () => saveProduct({ name: "Free", description: "", features: [], active: true }),
    setPriceActive: () => setPriceActive(made.priceId, false),
    startCheckout: () => startCheckout(made.priceId),
    switchPlan: () => switchPlan(made.priceId, 9),
  };
}

/*
 * The exported functions that read no session and check nothing: the caller
 * authorizes, as the README's Exports table says. `authorize` is the one
 * export the list of the module's functions leaves out, because the build
 * sends its calls to authorizeAsync. A new export fails the first test
 * until it is named here or in checked().
 */
const UNCHECKED = [
  "NoPaymentProviderError RenewTestSubscriptionsJob billingOptions changePayoutStatus",
  "changeSubscriptionPlan configure currentPlan customerFor customerSince dollarsToCents",
  "findCustomer findCustomerByUserId findCustomerByVendorId findPayment findPaymentByVendorId",
  "findPayoutByVendorId findPlanForSale findPrice findPriceByVendorId findProduct",
  "findProductByVendorId findRefundByVendorId findSubscription findSubscriptionByVendorId",
  "isOwnRecord isPaying isRunning listCatalog listCustomerActivity listCustomers listPayments",
  "listPayouts listPlans listPrices listProducts listRefunds listSubscriptionChanges",
  "listSubscriptions monthlyCents monthlyRecurringRevenue nextPeriodEnd pageCustomers",
  "pagePayments pagePayouts pageSubscriptions paymentsByMonth planChoices recordEvent",
  "recordPayment recordPayout recordRefund recordTestCheckout recurringCents",
  "renewTestSubscriptions sample testCheckoutOpen toDollars upsertCustomer upsertPrice",
  "upsertProduct upsertSubscription",
].flatMap((line) => line.split(" "));

/* The names of the functions a module exports, in name order. */
function functionsOf(module: Record<string, unknown>): string[] {
  return Object.keys(module)
    .filter((name) => typeof module[name] === "function")
    .sort();
}

/* Whether the class is the one a request with no signed-in user is refused with. */
function isRefusal(thrown: unknown): boolean {
  return thrown === AuthError;
}

test("signed out, with a hook that allows everything", () => {
  test("the lists name every exported function of billing", async () => {
    const names = [...UNCHECKED, ...Object.keys(checked(await rows()))].sort();

    equal(names.join(" "), functionsOf(api).join(" "));
  });

  test("every page, rpc and function that checks access refuses, asks no hook and writes nothing", async () => {
    const made = await rows();
    const before = everything();

    allowEverything(null);

    equal(session.isLoggedIn(), false);

    for (const [name, load] of Object.entries(pages(made))) {
      if (!PUBLIC_PAGES.includes(name)) {
        equal([name, isRefusal(await thrownClass(load))], [name, true]);
      }
    }

    for (const [name, call] of Object.entries(checked(made))) {
      equal([name, isRefusal(await thrownClass(call))], [name, true]);
    }

    for (const action of [
      BillingAction.Read,
      BillingAction.Import,
      BillingAction.ManageCatalog,
      BillingAction.ManageSubscriptions,
      BillingAction.ManageOwnSubscription,
    ]) {
      equal([action, await thrownClass(() => authorize(action))], [action, AuthError]);
      equal([action, await thrownClass(() => authorize(action, { userId: null }))], [action, AuthError]);
    }

    equal(asked, 0);
    equal(everything(), before);
  });

  test("an app whose currentUserId hook names a user with no session is refused the same", async () => {
    const made = await rows();
    const before = everything();

    allowEverything(U1);

    for (const [name, load] of Object.entries(pages(made))) {
      if (name !== "plans") {
        equal([name, await thrownClass(load)], [name, AuthError]);
      }
    }

    for (const [name, call] of Object.entries(checked(made))) {
      equal([name, await thrownClass(call)], [name, AuthError]);
    }

    equal(asked, 0);
    equal(everything(), before);
  });

  test("the two public pages show a visitor what is sold and nothing of a customer", async () => {
    const made = await rows();

    allowEverything(null);

    const plans = await loadPlans(asking(""), RES);
    const subscribe = await loadSubscribe(asking(made.priceId), RES);

    equal(plans.currentPriceId, null);
    equal(plans.currentProductId, null);
    equal(subscribe.signedIn, false);
    equal(subscribe.current, null);
    equal(asked, 0);
  });

  test("the same calls are allowed once the user is signed in", async () => {
    const made = await rows();

    allowEverything(U1);
    session.login(U1);

    equal(await thrownClass(() => loadOverview(asking(""), RES)), null);
    equal(await thrownClass(() => loadMySubscription(asking(""), RES)), null);
    equal(await thrownClass(() => setPriceActive(made.priceId, false)), null);

    // One call for each page, and two for the function: ManageCatalog and Read.
    equal(asked, 4);
  });
});
