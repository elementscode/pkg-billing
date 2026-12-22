# @elements/billing

Billing records for an Elements app: products, prices, customers,
subscriptions, payments, refunds and payouts. The package names no payment
vendor. A vendor package such as `@elements/billing-stripe` writes these
records by calling the functions this package exports. The package does not
import a ledger: the app posts journal entries from the hooks. Money is stored
as an integer number of cents.

## Tables

The tables are in the `billing` Postgres schema. The build applies the
migration in `src/migrations/` when the app installs the package.

| Table | Rows |
|---|---|
| `billing.products` | `name`, `kind` (`one_time` or `recurring`), `active`, `vendor`, `vendorId`. |
| `billing.prices` | `productId`, `amountCents`, `currency`, `interval` (null, `month` or `year`), `active`, `vendor`, `vendorId`. |
| `billing.customers` | `email`, `name`, `userId` (text, filled by the app, may be null), `vendor`, `vendorId`. |
| `billing.subscriptions` | `customerId`, `priceId`, `status`, `currentPeriodEnd`, `canceledAt`, `startedAt`, `trialEnd`, `quantity`, `endedAt`, `vendor`, `vendorId`. |
| `billing.payments` | `customerId`, `subscriptionId`, `occurredAt`, `grossCents`, `feeCents`, `taxCents`, `netCents`, `currency`, `description`, `vendor`, `vendorId`, `status` (`succeeded`, `partially_refunded`, `refunded`). |
| `billing.refunds` | `paymentId`, `occurredAt`, `amountCents`, `feeRefundedCents`, `vendor`, `vendorId`. |
| `billing.payouts` | `occurredAt`, `arrivalOn`, `amountCents`, `currency`, `vendor`, `vendorId`, `status`. |
| `billing.events` | One row per vendor event that was handled: `vendor`, `vendorId`, `kind`. |

A subscription has four fields that say when it ran and how much it is for.
They were added by the second migration, so a row written before it has the
dates null and `quantity` 1.

| Column | Type | Meaning |
|---|---|---|
| `startedAt` | `timestamptz`, may be null | When the subscription began. With a trial, the start of the trial. |
| `trialEnd` | `timestamptz`, may be null | When the trial ends or ended. Null with no trial. |
| `quantity` | `integer not null default 1` | How many of the price the subscription is for. Two licenses is 2. |
| `endedAt` | `timestamptz`, may be null | When it stopped being a subscription. |

`canceledAt` is when the cancellation was requested. A subscription canceled
at the end of its period has `canceledAt` set and `endedAt` later.

`vendor` is the vendor's name, such as `stripe`, and `vendorId` is the id of
the record at that vendor. A row the app made itself has both empty. Payments,
refunds, payouts and events have one row per `vendor` and `vendorId`.

## The `index.ts` edits

The `configure` call goes in the app's `setup/packages.ts`, which every process runs: the web server, the job
worker and tests. The routes go in `index.ts`, one for each page the app
shows. "Pages" below has the two files of an app page.

```ts
import * as billing from "@elements/billing";
import { checkout } from "@elements/billing-stripe";

billing.configure(config.billing, {
  authorize: (action) => {
    switch (action) {
      case billing.BillingAction.Read:
        requireFinance();
        break;

      case billing.BillingAction.Import:
        requireAdmin();
        break;
    }
  },

  checkout,

  onPaid: (payment) => {
    ledger.post({
      postedOn: payment.occurredAt.toISOString().slice(0, 10),
      memo: payment.description,
      source: payment.vendor,
      sourceId: payment.vendorId,
      lines: [
        { code: "1200", debitCents: payment.netCents, creditCents: 0 },
        { code: "6300", debitCents: payment.feeCents, creditCents: 0 },
        { code: "4000", debitCents: 0, creditCents: payment.grossCents },
      ],
    });
  },
});

```

```ts index.ts
import billingOverview from "#app/pages/billing/overview";
import billingCustomers from "#app/pages/billing/customers";
import billingCustomer from "#app/pages/billing/customer";

app.route("/billing", billingOverview);
app.route("/billing/customers", billingCustomers);
app.route("/billing/customers/:id", billingCustomer);
```

```jsoc config.jsoc
billing: {
  path: "/billing",
  currency: "usd",
},
```

## configure

```ts
function configure(opts?: BillingOptions, hooks?: BillingHooks): void;

interface BillingOptions {
  path?: string;     // where the app routes the overview page, "/billing" by default
  currency?: string; // the currency of a price or payment recorded without one, "usd" by default
}

interface BillingHooks {
  onPaid?: (payment: Payment) => void | Promise<void>;
  onRefunded?: (refund: Refund, payment: Payment) => void | Promise<void>;
  onPayout?: (payout: Payout) => void | Promise<void>;
  onSubscriptionChanged?: (subscription: Subscription) => void | Promise<void>;
  authorize?: (action: BillingAction) => unknown;
  checkout?: (request: CheckoutRequest) => Promise<string>;
}

interface CheckoutRequest {
  price: Price;
  product: Product;
  customer: Customer;
  quantity?: number;
  successUrl?: string;
  cancelUrl?: string;
}
```

- `onPaid` is called the first time a payment is recorded. The payment has
  `grossCents`, `feeCents` and `netCents` set.
- `onRefunded` is called the first time a refund is recorded, with the refund
  and the payment the refund belongs to.
- `onPayout` is called the first time a payout is recorded.
- `onSubscriptionChanged` is called when a subscription is added, and when the
  status, the price, the quantity, `currentPeriodEnd`, `canceledAt`,
  `startedAt`, `trialEnd` or `endedAt` of a subscription changes.
- Billing calls each `on` hook inside the `db.tx()` that writes the row. The
  rows a hook writes commit with billing's row. When a hook throws, billing's
  row and the hook's rows are rolled back, and the error reaches the caller.
- `authorize` is given a `BillingAction` and throws to refuse the current
  session. The `load` function of every page calls `authorize` first. When the
  app passes no `authorize`, each `load` function throws a `ForbiddenError`.
- `checkout` returns the URL of a checkout page for a price and a customer.
  `startCheckout` calls `checkout`. `@elements/billing-stripe` exports a
  function to pass here.

## Actions

`BillingAction` is an enum exported from `@elements/billing` and from
`@elements/billing/models`. Each function below calls the `authorize` hook
with its action as its first statement.

| Action | Allows | Functions that pass it |
|---|---|---|
| `BillingAction.Read` | Open billing's pages and read the rows they list. | The `load` function of each page: `overview`, `payments`, `subscriptions`, `customers`, `customer`, `products`, `payouts` |
| `BillingAction.Import` | Start an import of a vendor's history. | `importNow` in `@elements/billing-stripe` |

`authorize(action)` is exported for a vendor package. It calls the app's
`authorize` hook with the action, and throws a `ForbiddenError` when the app
passed no hook.

The types `Product`, `Price`, `Customer`, `Subscription`, `Payment`, `Refund`,
`Payout`, `CustomerActivity`, `CustomerLifetime` and the input types are
exported from `@elements/billing` and from `@elements/billing/models`. The
data type of a page is exported from that page, as in
`@elements/billing/pages/customers`.

## Functions

Every function has the `@server` build tag. `recordPayment`, `recordRefund`,
`recordPayout`, `upsertSubscription` and `startCheckout` return a promise, so
write `await` in front of each call.

| Function | Result |
|---|---|
| `upsertProduct(input)` | Adds a product, or changes the product with the same `id` or the same `vendor` and `vendorId`. Returns the product. |
| `upsertPrice(input)` | Adds or changes a price, found the same way. Returns the price. |
| `upsertCustomer(input)` | Adds or changes a customer, found by `id`, then by `vendor` and `vendorId`, then by `userId`. A field left out keeps its value. Returns the customer. |
| `upsertSubscription(input)` | Adds or changes a subscription and calls `onSubscriptionChanged` when the subscription is new or changed. `customerId` and `status` are required. `priceId`, `currentPeriodEnd`, `canceledAt`, `startedAt`, `trialEnd`, `quantity` and `endedAt` are optional: one left out keeps the value the row has, and on a new row is null, with `quantity` 1. A date passed as null is cleared. Returns the subscription. |
| `recordPayment(input)` | Records a payment once per `vendor` and `vendorId` and calls `onPaid`. Returns `{ record, isNew }`. |
| `recordRefund(input)` | Records a refund once, sets the payment's status and calls `onRefunded`. Returns `{ record, isNew }`. |
| `recordPayout(input)` | Records a payout once and calls `onPayout`. Returns `{ record, isNew }`. |
| `recordEvent(vendor, vendorId, kind?)` | Marks a vendor event as handled. Returns true the first time and false after that. |
| `startCheckout(priceId, buyer, urls?)` | Makes the buyer a customer and returns the URL from the `checkout` hook. |
| `subscriptionOf(userId)` | The subscription of the customer with that `userId`, or undefined. A subscription that is being paid is returned before one that ended. |
| `monthlyRecurringRevenue()` | `{ monthlyCents, subscriptions, trials, currency }`. `monthlyCents` and `subscriptions` cover the subscriptions that are paying: status `active` or `past_due`, and `endedAt` empty or in the future. Each one counts its price times its `quantity`, and a yearly price counts as a twelfth. A `trialing` subscription pays nothing yet, so it is in neither figure and is counted in `trials`. A `canceled` or ended subscription is in none of the three. |
| `paymentsByMonth(months?, until?)` | One row per month, oldest first: `month`, `payments`, `grossCents`, `feeCents`, `netCents`, `refundedCents`. |
| `customerSince(id)` | The day a customer began: the earliest of the start of their subscriptions, their payments and the day their row was added. Throws a `NotFoundError` when no customer has the id. |
| `listCustomerActivity(customerId)` | Every payment and refund of one customer, the newest first, each with `kind` (`payment` or `refund`), `grossCents`, `feeCents` and `netCents`. The amounts of a refund are negative. |
| `listProducts()`, `listPrices(productId?)`, `listCustomers()`, `listSubscriptions(customerId?)`, `listPayments(limit?)`, `listRefunds(paymentId?)`, `listPayouts()` | The rows of each table. Prices come with the product name, customers with their payment totals, subscriptions with customer, product and price, payments with the customer. |
| `findProduct(id)`, `findPrice(id)`, `findCustomer(id)`, `findSubscription(id)`, `findPayment(id)`, `findRefund(id)`, `findPayout(id)` | The row with that id. Throws a `NotFoundError` when no row has the id. |
| `findProductByVendorId(vendor, vendorId)` and the same for price, customer, subscription, payment, refund and payout | The row a vendor knows by `vendorId`, or undefined. |
| `findCustomerByUserId(userId)` | The customer the app matched to a user, or undefined. |

A record function that is given a `vendor` and `vendorId` it has recorded
before changes no row, calls no hook and returns the first row with
`isNew: false`.

A vendor package calls `recordPayment` once per payment, after it has read the
vendor's fee. `onPaid` is therefore called with the gross amount, the fee and
the net amount, and a journal entry posted from `onPaid` has all three.

## Pages

The package has no router and no `<html>` page. Each page is one folder under
`src/pages` with two files. `index.ts` exports the page's data type and a
default `load(req, res)` function, which calls `authorize`, reads the rows
and returns the data. `template.ehtml` exports one template that takes the
data in its `data` attribute and holds the content of the page. The app
routes each page and renders the template in its own layout.

| Page folder | Tag | Data type | Route in the app | What `load` checks |
|---|---|---|---|---|
| `overview` | `<Overview>` | `OverviewData` | `<path>` | `authorize(BillingAction.Read)` |
| `payments` | `<Payments>` | `PaymentsData` | `<path>/payments` | `authorize(BillingAction.Read)` |
| `subscriptions` | `<Subscriptions>` | `SubscriptionsData` | `<path>/subscriptions` | `authorize(BillingAction.Read)` |
| `customers` | `<Customers>` | `CustomersData` | `<path>/customers` | `authorize(BillingAction.Read)` |
| `customer` | `<Customer>` | `CustomerData` | `<path>/customers/:id` | `authorize(BillingAction.Read)`, then throws a `NotFoundError` when no customer has the id in `req.params.id` |
| `products` | `<Products>` | `ProductsData` | `<path>/products` | `authorize(BillingAction.Read)` |
| `payouts` | `<Payouts>` | `PayoutsData` | `<path>/payouts` | `authorize(BillingAction.Read)` |

`<path>` is the `path` option. Every data type has `title`, for the app's
`<title>`, and `path`. The customers page links each customer's name to
`<path>/customers/<id>`, so an app that routes the customers page also routes
the customer page.

The customer page shows one customer: the name, the email, the day the
customer began, their subscriptions (plan, quantity, status, started, trial
end, ended), every payment and refund the newest first with gross, fee and
net, and three totals: paid, refunded, and paid less refunded.

The two files of an app page:

```ts app/pages/billing/customers/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/billing/pages/customers";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({
    data: load(req, res),
  });
}
```

```ehtml app/pages/billing/customers/template.ehtml
import type { CustomersData } from "@elements/billing/pages/customers";
import { Customers } from "@elements/billing/pages/customers/template";
import { SiteLayout } from "#app/shared/templates/site-layout";

<html lang="en" (
  data: CustomersData,
)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <SiteLayout>
      <Customers {data} />
    </SiteLayout>
  </body>
</html>
```

The page templates are built from smaller templates, each exported as
`@elements/billing/templates/<name>`:
`payment-list` (`PaymentList`), `subscription-list` (`SubscriptionList`),
`customer-list` (`CustomerList`), `product-list` (`ProductList`),
`payout-list` (`PayoutList`), `revenue-summary` (`RevenueSummary`),
`revenue-chart` (`RevenueChart`), `customer-subscriptions`
(`CustomerSubscriptions`), `customer-activity` (`CustomerActivityList`) and
`customer-lifetime` (`CustomerLifetimeSummary`).

`SubscriptionList` writes a quantity other than 1 before the price, as in
`2 × $50.00 per month`, and writes the day a trial ends after the status of
a subscription that is trialing.

`RevenueSummary` writes the recurring revenue of the paying subscriptions
with their count, as in `554 paying subscriptions`, and under it the trials
as their own count, as in `173 trials running`. Trials are not part of the
revenue figure.

## Tests

`src/test.ts` checks the record, upsert and summary functions and the pages.
`src/rollback.test.ts` commits for real and proves that a hook that writes a
row and then throws leaves neither the payment nor the hook's row.
