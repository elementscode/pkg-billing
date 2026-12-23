import { Request, Response } from "@elements/app";
import { listCatalog } from "../../catalog";
import { authorize, billingOptions } from "../../configure";
import { BillingAction, CatalogProduct } from "../../models";

/**
 * What the products page shows. title is the page's title, for the app's
 * <title>. path is the billing path from the app's config, and the links
 * in the page start with it. products is every product with its prices and
 * its links to the vendor. canManage is whether the current session may
 * add and change products and prices: without it the page only lists them.
 */
export interface ProductsData {
  title: string;
  path: string;
  canManage: boolean;
  products: CatalogProduct[];
}

/* Whether the app's authorize hook allows the session to change the
   catalog. The functions that change it ask again themselves. */
function mayManage(): boolean {
  try {
    authorize(BillingAction.ManageCatalog);
  } catch {
    return false;
  }

  return true;
}

/**
 * Loads the products page: every product with its description, features
 * and prices. It has a route's signature, so an app's route passes its own
 * req and res.
 *
 * @server
 */
export default function load(req: Request, res: Response): ProductsData {
  authorize(BillingAction.Read);

  return {
    title: "Products",
    path: billingOptions().path,
    canManage: mayManage(),
    products: listCatalog(),
  };
}
