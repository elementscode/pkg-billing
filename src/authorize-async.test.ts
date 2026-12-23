import { Request, Response, test, equal } from "@elements/app";
import { addPrice, listCatalog, saveProduct, setPriceActive } from "./catalog";
import { configure } from "./configure";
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

const REFUSED = "refused after a wait";

/* An authorize hook that answers late, as one that reads the user's roles
   from the database does. It refuses the actions it is given and allows
   the others. */
function refuseLater(...refused: BillingAction[]): (asked: BillingAction) => Promise<void> {
  return async (asked) => {
    await Promise.resolve();

    if (refused.includes(asked)) {
      throw new Error(REFUSED);
    }
  };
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
    configure({}, { authorize: () => {} });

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

  test("the products page says the session may not manage the catalog when the hook refuses after a wait", async () => {
    configure({}, { authorize: refuseLater(BillingAction.ManageCatalog) });

    equal(loadProducts(REQ, RES).canManage, false);

    configure({}, { authorize: refuseLater() });

    equal(loadProducts(REQ, RES).canManage, true);
  });
});
