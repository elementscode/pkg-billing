import { ForbiddenError, equal, session, test } from "@elements/app";
import { addPrice, listCatalog, saveProduct, setPriceActive } from "./catalog";
import { configure } from "./configure";
import { BillingAction, PriceInterval } from "./models";
import { findPrice, upsertPrice, upsertProduct } from "./services";

const STAFF = "019b0000-0000-7000-8000-0000000000a1";

/* The class of what the call throws, or null when it throws nothing. */
async function thrownClass(call: () => unknown): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return (error as Error).constructor;
  }

  return null;
}

test("the functions that change the catalog answer with what the products page shows", () => {
  test("a user who may manage the catalog and may not read billing is refused, and nothing is written", async () => {
    const product = upsertProduct({ name: "Team" });
    const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });

    session.login(STAFF);
    configure({}, { authorize: (action) => action === BillingAction.ManageCatalog });

    const team = { name: "Company", description: "", features: [], active: true };

    // Each of the three rpcs, by name: what it throws and what it returns.
    const calls: Record<string, () => unknown> = {
      saveProduct: () => saveProduct(team),
      saveProductWithId: () => saveProduct({ ...team, id: product.id }),
      addPrice: () => addPrice({ productId: product.id, amount: "1", interval: null }),
      setPriceActive: () => setPriceActive(price.id, false),
    };

    for (const [name, call] of Object.entries(calls)) {
      let returned: unknown = undefined;

      const thrown = await thrownClass(async () => {
        returned = await call();
      });

      equal([name, thrown], [name, ForbiddenError]);
      equal([name, returned], [name, undefined]);
    }

    const catalog = listCatalog();

    equal(catalog.length, 1);
    equal(catalog[0].name, "Team");
    equal(catalog[0].prices.length, 1);
    equal(findPrice(price.id).active, true);
  });

  test("a user who may do both is answered", async () => {
    session.login(STAFF);

    configure({}, {
      authorize: (action) => action === BillingAction.ManageCatalog || action === BillingAction.Read,
    });

    const saved = await saveProduct({ name: "Team", description: "", features: [], active: true });

    equal(saved.name, "Team");
    equal((await addPrice({ productId: saved.id, amount: "50", interval: PriceInterval.Month })).prices.length, 1);
  });
});
