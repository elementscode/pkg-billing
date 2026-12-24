import { ForbiddenError, Request, Response, session, test, equal } from "@elements/app";
import { addPrice, listCatalog, saveProduct, setPriceActive } from "./catalog";
import { BillingHooks, BillingOptions, configure as setHooks } from "./configure";
import { BillingAction, PriceInterval } from "./models";
import loadCustomer from "./pages/customer";
import loadCustomers from "./pages/customers";
import loadOverview from "./pages/overview";
import loadPayments from "./pages/payments";
import loadPayouts from "./pages/payouts";
import loadProducts from "./pages/products";
import loadSubscriptions from "./pages/subscriptions";
import { findPrice } from "./services";

const REQ = { params: {}, query: {} } as unknown as Request;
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

const REFUSED = "refused after a wait";

/* An authorize hook that answers late, as one that reads the user's roles
   from the database does. It refuses the actions it is given and allows
   the others. */
function refuseLater(...refused: BillingAction[]): (asked: BillingAction) => Promise<boolean> {
  return async (asked) => {
    await Promise.resolve();

    if (refused.includes(asked)) {
      throw new Error(REFUSED);
    }

    return true;
  };
}

/* An authorize hook that answers late with the value it is given. */
function answerLater(answer: boolean): () => Promise<boolean> {
  return async () => {
    await Promise.resolve();

    return answer;
  };
}

/* What thrown() returns for a ForbiddenError, which billing throws with no message. */
const NOT_TRUE = "a ForbiddenError";

/**
 * What the call throws: NOT_TRUE for a ForbiddenError, the message of
 * another error, or "" when it throws nothing.
 */
async function thrown(call: () => unknown): Promise<string> {
  try {
    await call();
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NOT_TRUE;
    }

    return (error as Error).message;
  }

  return "";
}

const TEAM = {
  name: "Team",
  description: "For a small team.",
  features: ["Five seats"],
  active: true,
};

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("an async authorize hook", () => {
  test("a hook that refuses Read after a wait refuses every page's load", async () => {
    configure({}, { authorize: refuseLater(BillingAction.Read) });

    equal(await thrown(() => loadOverview(REQ, RES)), REFUSED);
    equal(await thrown(() => loadPayments(REQ, RES)), REFUSED);
    equal(await thrown(() => loadSubscriptions(REQ, RES)), REFUSED);
    equal(await thrown(() => loadCustomers(REQ, RES)), REFUSED);
    equal(await thrown(() => loadCustomer(REQ, RES)), REFUSED);
    equal(await thrown(() => loadProducts(REQ, RES)), REFUSED);
    equal(await thrown(() => loadPayouts(REQ, RES)), REFUSED);
  });

  test("a hook that refuses ManageCatalog after a wait refuses the three functions, and nothing is written", async () => {
    configure({}, { authorize: () => true });

    const product = saveProduct(TEAM);
    const price = addPrice({ productId: product.id, amount: "50", interval: PriceInterval.Month }).prices[0];

    configure({}, { authorize: refuseLater(BillingAction.ManageCatalog) });

    equal(await thrown(() => saveProduct({ ...TEAM, name: "Company" })), REFUSED);
    equal(await thrown(() => addPrice({ productId: product.id, amount: "5", interval: null })), REFUSED);
    equal(await thrown(() => setPriceActive(price.id, false)), REFUSED);

    const catalog = listCatalog();

    equal(catalog.length, 1);
    equal(catalog[0].name, "Team");
    equal(catalog[0].prices.length, 1);
    equal(findPrice(price.id).active, true);
  });

  test("a hook that returns nothing is refused", async () => {
    // An app written for the old rule, where a hook allowed by not throwing.
    configure({}, { authorize: (() => {}) as unknown as () => boolean });

    equal(await thrown(() => loadOverview(REQ, RES)), NOT_TRUE);
    equal(await thrown(() => saveProduct(TEAM)), NOT_TRUE);
    equal(listCatalog().length, 0);
  });

  test("an async hook that returns true is allowed", async () => {
    configure({}, { authorize: answerLater(true) });

    equal(await thrown(() => loadOverview(REQ, RES)), "");
    equal(await thrown(() => loadPayments(REQ, RES)), "");
    equal(saveProduct(TEAM).name, "Team");
    equal(loadProducts(REQ, RES).canManage, true);
  });

  test("an async hook that returns false is refused, and so is a value that is not true", async () => {
    configure({}, { authorize: answerLater(false) });

    equal(await thrown(() => loadOverview(REQ, RES)), NOT_TRUE);
    equal(await thrown(() => saveProduct(TEAM)), NOT_TRUE);
    equal(listCatalog().length, 0);

    configure({}, { authorize: (async () => "yes") as unknown as () => Promise<boolean> });

    equal(await thrown(() => loadOverview(REQ, RES)), NOT_TRUE);
  });

  test("the products page says the session may not manage the catalog when the hook returns false for it", async () => {
    configure({}, { authorize: async (asked) => asked !== BillingAction.ManageCatalog });

    equal(loadProducts(REQ, RES).canManage, false);
  });

  test("the products page says the session may not manage the catalog when the hook refuses after a wait", async () => {
    configure({}, { authorize: refuseLater(BillingAction.ManageCatalog) });

    equal(loadProducts(REQ, RES).canManage, false);

    configure({}, { authorize: refuseLater() });

    equal(loadProducts(REQ, RES).canManage, true);
  });
});
