import { ValidationError, db } from "@elements/app";
import { authorize, priceUrl, productUrl, reportPriceSaved, reportProductSaved } from "./configure";
import {
  BillingAction,
  CatalogPrice,
  CatalogProduct,
  NewPrice,
  Price,
  PriceInterval,
  Product,
  SavedProduct,
} from "./models";
import { findPrice, findProduct, listPrices, listProducts, upsertPrice, upsertProduct } from "./services";

/**
 * The products page's functions. Each one that changes a row calls the
 * app's `authorize` hook with `BillingAction.ManageCatalog` first, writes
 * the row, and calls `onProductSaved` or `onPriceSaved` in the same
 * `db.tx()`, so a vendor package writes the row to the vendor in the same
 * action. When the vendor refuses, the row is not written.
 */

/* An amount of dollars as a person types it: digits, with at most two more
   after a point. A dollar sign, commas and spaces are allowed. */
const DOLLARS = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * The whole cents of an amount typed in dollars: "50" is 5000, "49.5" is
 * 4950 and "$1,200.00" is 120000. Text that is not an amount of dollars
 * and cents throws a ValidationError.
 *
 * @server
 */
export function dollarsToCents(amount: string): number {
  const match = DOLLARS.exec(String(amount ?? "").replace(/[$,\s]/g, ""));

  if (!match) {
    throw new ValidationError("Enter the price in dollars, such as 50 or 49.50.");
  }

  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));

  if (!Number.isSafeInteger(cents)) {
    throw new ValidationError("That price is too large.");
  }

  return cents;
}

/* The days of a trial as a person types them: "" or nothing is no trial,
   and anything else is a whole number of days, one or more. */
function trialDaysOf(typed: string | number | null): number | null {
  const text = String(typed ?? "").trim();

  if (text === "") {
    return null;
  }

  const days = Number(text);

  if (!Number.isSafeInteger(days) || days < 1) {
    throw new ValidationError("Enter the trial as a whole number of days, such as 14, or leave it empty.");
  }

  return days;
}

/* The product with its link to the vendor and its prices with theirs. Each
   hook call is waited for before the next, so the prices are a loop and not
   a map. */
function withPrices(product: Product, prices: Price[]): CatalogProduct {
  const url = productUrl(product);
  const linked: CatalogPrice[] = [];

  for (const price of prices) {
    linked.push({ ...price, url: priceUrl(price) });
  }

  return { ...product, url, prices: linked };
}

/**
 * Every product with its prices and its links to the vendor, ordered by
 * name. A product's prices are ordered by amount.
 *
 * @server
 */
export function listCatalog(): CatalogProduct[] {
  const prices = listPrices();
  const catalog: CatalogProduct[] = [];

  for (const product of listProducts()) {
    catalog.push(withPrices(product, prices.filter((price) => price.productId === product.id)));
  }

  return catalog;
}

/* One product as the products page shows it. */
function catalogProduct(productId: string): CatalogProduct {
  return withPrices(findProduct(productId), listPrices(productId));
}

/**
 * Adds a product, or with an id changes its name, description, features
 * and whether it is active. Returns the product as the products page shows
 * it.
 *
 * @rpc
 */
export function saveProduct(input: SavedProduct): CatalogProduct {
  authorize(BillingAction.ManageCatalog);

  // The answer is the product as the products page shows it, so the
  // caller is asked for what that page asks before anything is written.
  authorize(BillingAction.Read);

  const name = String(input.name ?? "").trim();

  if (name === "") {
    throw new ValidationError("A product needs a name.");
  }

  const trialDays = input.trialDays === undefined ? undefined : trialDaysOf(input.trialDays);

  return db.tx(() => {
    const product = upsertProduct({
      id: input.id ? input.id : undefined,
      name,
      description: String(input.description ?? "").trim(),
      features: (input.features ?? []).map((line) => String(line)),
      active: input.active !== false,
      trialDays,
    });

    reportProductSaved(product);

    return catalogProduct(product.id);
  });
}

/**
 * Adds a price to a product. The amount is typed in dollars and stored in
 * cents. Returns the product with the new price.
 *
 * A price's amount is never changed afterwards, because a payment vendor
 * keeps a price as it was sold. To change what a product costs, archive
 * the price and add another.
 *
 * @rpc
 */
export function addPrice(input: NewPrice): CatalogProduct {
  authorize(BillingAction.ManageCatalog);
  authorize(BillingAction.Read);

  const amountCents = dollarsToCents(input.amount);
  const interval = input.interval ?? null;

  if (interval !== null && interval !== PriceInterval.Month && interval !== PriceInterval.Year) {
    throw new ValidationError("A price is charged each month, each year or once.");
  }

  return db.tx(() => {
    const product = findProduct(input.productId);
    const price = upsertPrice({ productId: product.id, amountCents, interval });

    reportPriceSaved(price);

    return catalogProduct(product.id);
  });
}

/**
 * Archives a price, or with `active` true restores it. An archived price
 * is not offered by `listPlans` and cannot be checked out. Subscriptions
 * that already have the price keep it. Returns the price's product.
 *
 * @rpc
 */
export function setPriceActive(priceId: string, active: boolean): CatalogProduct {
  authorize(BillingAction.ManageCatalog);
  authorize(BillingAction.Read);

  return db.tx(() => {
    const existing = findPrice(priceId);

    const price = upsertPrice({
      id: existing.id,
      productId: existing.productId,
      amountCents: existing.amountCents,
      active: active === true,
    });

    reportPriceSaved(price);

    return catalogProduct(price.productId);
  });
}
