import { Request, Response, session, test, equal } from "@elements/app";
import { addPrice, dollarsToCents, listCatalog, saveProduct, setPriceActive } from "./catalog";
import { BillingHooks, BillingOptions, authorize, configure as setHooks } from "./configure";
import { BillingAction, Price, PriceInterval, Product } from "./models";
import loadProducts from "./pages/products";
import { Products as ProductsPage } from "./pages/products/template";
import { findPrice, findProduct, listPlans, upsertPrice, upsertProduct } from "./services";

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

/** An authorize hook that throws for one action and allows the others. */
function refuse(action: BillingAction): (asked: BillingAction) => boolean {
  return (asked) => {
    if (asked === action) {
      throw new Error("refused");
    }

    return true;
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
  features: ["Five seats", "Email support"],
  active: true,
};

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("products and prices", () => {
  test("dollarsToCents reads dollars as whole cents", () => {
    equal(dollarsToCents("50"), 5000);
    equal(dollarsToCents("49.5"), 4950);
    equal(dollarsToCents("49.50"), 4950);
    equal(dollarsToCents("0.07"), 7);
    equal(dollarsToCents("19.99"), 1999);
    equal(dollarsToCents(" $1,200.00 "), 120000);
    equal(dollarsToCents("0"), 0);
  });

  test("dollarsToCents refuses text that is not dollars and cents", async () => {
    for (const text of ["", "abc", "-5", "5.123", "5.", ".5", "1e3", "5 dollars"]) {
      equal((await thrown(() => dollarsToCents(text))).includes("in dollars"), true);
    }
  });

  test("saveProduct adds a product with its description and features, and changes it by id", () => {
    configure({}, { authorize: () => true });

    const added = saveProduct({ ...TEAM, name: "  Team  ", features: ["Five seats", "", "Email support"] });

    equal(added.name, "Team");
    equal(added.description, "For a small team.");
    equal(added.features, ["Five seats", "Email support"]);
    equal(added.active, true);
    equal(added.prices, []);
    equal(added.url, null);
    equal(added.vendorId, null);

    const changed = saveProduct({
      id: added.id,
      name: "Team plan",
      description: "",
      features: ["Ten seats"],
      active: false,
    });

    equal(changed.id, added.id);
    equal(changed.name, "Team plan");
    equal(changed.description, null);
    equal(changed.features, ["Ten seats"]);
    equal(changed.active, false);
    equal(findProduct(added.id).name, "Team plan");
  });

  test("saveProduct refuses a product with no name", async () => {
    configure({}, { authorize: () => true });

    equal(await thrown(() => saveProduct({ ...TEAM, name: "  " })), "A product needs a name.");
    equal(listCatalog().length, 0);
  });

  test("addPrice stores dollars as cents with the interval, and listCatalog orders a product's prices by amount", () => {
    configure({}, { authorize: () => true });

    const product = saveProduct(TEAM);

    addPrice({ productId: product.id, amount: "480", interval: PriceInterval.Year });
    addPrice({ productId: product.id, amount: "50.00", interval: PriceInterval.Month });

    const saved = addPrice({ productId: product.id, amount: "99", interval: null });

    equal(saved.prices.map((price) => price.amountCents), [5000, 9900, 48000]);
    equal(saved.prices.map((price) => price.interval), [PriceInterval.Month, null, PriceInterval.Year]);
    equal(saved.prices.every((price) => price.active && price.currency === "USD"), true);
    equal(listCatalog()[0].prices.length, 3);
    equal(listPlans().map((plan) => plan.amountCents), [5000, 48000]);
  });

  test("addPrice refuses an amount that is not dollars, an interval billing does not have, and a product that is not there", async () => {
    configure({}, { authorize: () => true });

    const product = saveProduct(TEAM);
    const week = "week" as PriceInterval;

    equal((await thrown(() => addPrice({ productId: product.id, amount: "fifty", interval: null }))).includes("in dollars"), true);
    equal((await thrown(() => addPrice({ productId: product.id, amount: "5", interval: week }))).includes("each month"), true);

    const missing = "019b0000-0000-7000-8000-000000000000";

    equal(await thrown(() => addPrice({ productId: missing, amount: "5", interval: null })), "No product has that id.");
    equal(listCatalog()[0].prices.length, 0);
  });

  test("setPriceActive archives and restores a price and keeps its amount and interval", () => {
    configure({}, { authorize: () => true });

    const product = saveProduct(TEAM);
    const price = addPrice({ productId: product.id, amount: "50", interval: PriceInterval.Month }).prices[0];
    const archived = setPriceActive(price.id, false);

    equal(archived.id, product.id);
    equal(archived.prices[0].active, false);
    equal(archived.prices[0].amountCents, 5000);
    equal(archived.prices[0].interval, PriceInterval.Month);
    equal(listPlans().length, 0);

    equal(setPriceActive(price.id, true).prices[0].active, true);
    equal(listPlans().length, 1);
  });

  test("onProductSaved and onPriceSaved are called with the saved row, and what they write is returned", () => {
    const products: Product[] = [];
    const prices: Price[] = [];

    configure({}, {
      authorize: () => true,

      // A vendor package makes the row at the vendor and saves its id there.
      onProductSaved: (product) => {
        products.push(product);

        if (!product.vendorId) {
          upsertProduct({ id: product.id, name: product.name, vendor: "testpay", vendorId: "prod_1" });
        }
      },

      onPriceSaved: async (price) => {
        prices.push(price);

        if (!price.vendorId) {
          upsertPrice({
            id: price.id,
            productId: price.productId,
            amountCents: price.amountCents,
            vendor: "testpay",
            vendorId: "price_1",
          });
        }
      },

      productUrl: (product) => (product.vendorId ? `https://pay.example.com/products/${product.vendorId}` : null),
      priceUrl: (price) => (price.vendorId ? `https://pay.example.com/prices/${price.vendorId}` : null),
    });

    const product = saveProduct(TEAM);

    equal(products.length, 1);
    equal(products[0].features, ["Five seats", "Email support"]);
    equal(product.vendor, "testpay");
    equal(product.vendorId, "prod_1");
    equal(product.url, "https://pay.example.com/products/prod_1");

    saveProduct({ ...TEAM, id: product.id, name: "Team plan" });

    equal(products.length, 2);
    equal(products[1].name, "Team plan");
    equal(products[1].vendorId, "prod_1");

    const withPrice = addPrice({ productId: product.id, amount: "50", interval: PriceInterval.Month });

    equal(prices.length, 1);
    equal(prices[0].amountCents, 5000);
    equal(withPrice.prices[0].vendorId, "price_1");
    equal(withPrice.prices[0].url, "https://pay.example.com/prices/price_1");

    setPriceActive(withPrice.prices[0].id, false);

    equal(prices.length, 2);
    equal(prices[1].active, false);
    equal(prices[1].vendorId, "price_1");
    equal(listCatalog()[0].prices[0].url, "https://pay.example.com/prices/price_1");
  });

  test("productUrl and priceUrl hooks that answer after a wait give the link, not a promise", async () => {
    configure({}, {
      authorize: () => true,

      // A vendor package that reads its own table for the link is async.
      productUrl: async (product) => {
        await Promise.resolve();

        return `https://pay.example.com/products/${product.name}`;
      },

      priceUrl: async (price) => {
        await Promise.resolve();

        return `https://pay.example.com/prices/${price.amountCents}`;
      },
    });

    const product = saveProduct(TEAM);

    equal(product.url, "https://pay.example.com/products/Team");

    addPrice({ productId: product.id, amount: "50", interval: PriceInterval.Month });

    const withPrices = addPrice({ productId: product.id, amount: "480", interval: PriceInterval.Year });

    equal(withPrices.prices.map((price) => price.url), [
      "https://pay.example.com/prices/5000",
      "https://pay.example.com/prices/48000",
    ]);

    const catalog = listCatalog();

    equal(catalog[0].url, "https://pay.example.com/products/Team");
    equal(catalog[0].prices[1].url, "https://pay.example.com/prices/48000");
    equal(loadProducts(REQ, RES).products[0].prices[0].url, "https://pay.example.com/prices/5000");
  });

  test("the error of a save hook that throws reaches the caller", async () => {
    configure({}, {
      authorize: () => true,

      onPriceSaved: () => {
        throw new Error("the vendor refused");
      },
    });

    const product = saveProduct(TEAM);

    equal(await thrown(() => addPrice({ productId: product.id, amount: "50", interval: null })), "the vendor refused");
  });

  test("a hook that refuses BillingAction.ManageCatalog refuses the three functions and allows the page", async () => {
    configure({}, { authorize: () => true });

    const product = saveProduct(TEAM);
    const price = addPrice({ productId: product.id, amount: "50", interval: PriceInterval.Month }).prices[0];

    configure({}, { authorize: refuse(BillingAction.ManageCatalog) });

    equal(await thrown(() => saveProduct(TEAM)), "refused");
    equal(await thrown(() => addPrice({ productId: product.id, amount: "5", interval: null })), "refused");
    equal(await thrown(() => setPriceActive(price.id, false)), "refused");
    equal(await thrown(() => authorize(BillingAction.Import)), "");
    equal(findPrice(price.id).active, true);
    equal(listCatalog().length, 1);

    const data = loadProducts(REQ, RES);
    const page = new ProductsPage({ data }).toHtml();

    equal(data.canManage, false);
    equal(page.includes("Team"), true);
    equal(page.includes("$50.00 per month"), true);
    equal(page.includes("Add price"), false);
    equal(page.includes("Add product"), false);
    equal(page.includes("Archive"), false);
  });

  test("with no authorize hook the three functions refuse", async () => {
    configure();

    equal((await thrown(() => saveProduct(TEAM))).includes("authorize"), true);
    equal((await thrown(() => addPrice({ productId: "x", amount: "5", interval: null }))).includes("authorize"), true);
    equal((await thrown(() => setPriceActive("x", false))).includes("authorize"), true);
  });

  test("a hook that refuses BillingAction.Read refuses the page, and the three functions, which answer with the page's data", async () => {
    configure({}, { authorize: refuse(BillingAction.Read) });

    equal(await thrown(() => loadProducts(REQ, RES)), "refused");
    equal(await thrown(() => saveProduct(TEAM)), "refused");
    equal(listCatalog().length, 0);
  });

  test("the products page shows each product with its description, features, prices, forms and vendor links", () => {
    configure({}, {
      authorize: () => true,
      productUrl: (product) => (product.vendorId ? `https://pay.example.com/products/${product.vendorId}` : null),
      priceUrl: (price) => (price.vendorId ? `https://pay.example.com/prices/${price.vendorId}` : null),
    });

    const team = saveProduct(TEAM);

    addPrice({ productId: team.id, amount: "50", interval: PriceInterval.Month });
    upsertPrice({ productId: team.id, amountCents: 48000, interval: PriceInterval.Year, active: false });

    const linked = upsertProduct({ name: "Solo", vendor: "testpay", vendorId: "prod_9" });

    upsertPrice({ productId: linked.id, amountCents: 2000, vendor: "testpay", vendorId: "price_9" });

    const data = loadProducts(REQ, RES);
    const page = new ProductsPage({ data }).toHtml();

    equal(data.title, "Products");
    equal(data.canManage, true);
    equal(data.products.map((product) => product.name), ["Solo", "Team"]);

    equal(page.includes("For a small team."), true);
    equal(page.includes("Five seats"), true);
    equal(page.includes("Email support"), true);
    equal(page.includes("$50.00 per month"), true);
    equal(page.includes("$480.00 per year"), true);
    equal(page.includes("$20.00 once"), true);
    equal(page.includes("Archived"), true);
    equal(page.includes("Restore"), true);
    equal(page.includes("Add product"), true);
    equal(page.includes("Add price"), true);
    equal(page.includes("Change"), true);
    equal(page.includes("Open in Testpay"), true);
    equal(page.includes("https://pay.example.com/products/prod_9"), true);
    equal(page.includes("https://pay.example.com/prices/price_9"), true);
    equal(page.split("Open in Testpay").length - 1, 2);
  });

  test("the products page with no product says so", () => {
    configure({}, { authorize: () => true });

    const page = new ProductsPage({ data: loadProducts(REQ, RES) }).toHtml();

    equal(page.includes("No products yet."), true);
  });
});
