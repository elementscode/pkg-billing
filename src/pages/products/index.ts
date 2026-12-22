import { Request, Response } from "@elements/app";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, PriceWithProduct, Product } from "../../models";
import { listPrices, listProducts } from "../../services";

/**
 * What the products page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it.
 */
export interface ProductsData {
  title: string;
  path: string;
  products: Product[];
  prices: PriceWithProduct[];
}

/**
 * Loads the products page: every product and every price. It has a
 * route's signature, so an app's route passes its own req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): ProductsData {
  authorize(BillingAction.Read);

  return {
    title: "Products",
    path: billingOptions().path,
    products: listProducts(),
    prices: listPrices(),
  };
}
