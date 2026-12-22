import { Router } from "@elements/app";
import customers from "./pages/customers";
import overview from "./pages/overview";
import payments from "./pages/payments";
import payouts from "./pages/payouts";
import products from "./pages/products";
import subscriptions from "./pages/subscriptions";

/**
 * Billing's pages. The app mounts it at the path it passed to configure:
 *
 *   import { router as billingRouter } from "@elements/billing/router";
 *
 *   app.route("/billing/*", billingRouter);
 *
 * @server
 */
export const router: Router = new Router();

router.route("/", overview);
router.route("/payments", payments);
router.route("/subscriptions", subscriptions);
router.route("/customers", customers);
router.route("/products", products);
router.route("/payouts", payouts);
