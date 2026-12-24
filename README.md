# @elements/billing

Billing records for an Elements app: products, prices, customers,
subscriptions, payments, refunds and payouts, with seven pages that list
them. The package names no payment vendor. A vendor package writes the
records by calling the functions billing exports. Money is an integer
number of cents.

## Integration

### Install

```bash Terminal
elements install @elements/billing
```

Billing records the rows it is given and charges nobody: it takes no card
and renews no subscription, and `cancelSubscription` changes billing's
record and calls no vendor. A vendor package such as
`@elements/billing-stripe` takes the payments and writes the rows.

### Config Keys

No key has to be set. `currency` has a working default, listed under
"Configuration".

### Setup

```ts setup/packages.ts
import { session } from "@elements/app";
import * as billing from "@elements/billing";

billing.configure({}, {
  authorize: () => session.isLoggedIn(),
});
```

Billing allows an action only when `authorize` returns `true`. "Permissions"
lists the actions for an app that checks a role.

With no vendor package, the app records a subscription and each payment
itself with `upsertSubscription` and `recordPayment`. `plan` is a row of
`listPlans()`, and `vendor` with `vendorId` is a pair the app uses once.

```ts app/shared/subscribe.ts
import * as billing from "@elements/billing";

/** @server */
export async function subscribe(userId: string, email: string, plan: billing.PlanForSale) {
  const customer = billing.upsertCustomer({ userId, email });
  const periodEndsAt = new Date();

  periodEndsAt.setMonth(periodEndsAt.getMonth() + 1);

  const subscription = await billing.upsertSubscription({
    customerId: customer.id,
    priceId: plan.priceId,
    status: billing.SubscriptionStatus.Active,
    currentPeriodEndsAt: periodEndsAt,
  });

  await billing.recordPayment({
    vendor: "app",
    vendorId: `${subscription.id}-1`,
    subscriptionId: subscription.id,
    grossCents: plan.amountCents,
  });
}
```

No code bills the second month. A renewal is one more `recordPayment` and
an `upsertSubscription` with the next `currentPeriodEndsAt`, called by the
vendor package's webhook or by a job the app writes.

### Routes

These two pages work by themselves: the overview and the payments page.

```ts index.ts
import billingOverview from "#app/pages/billing/overview";
import billingPayments from "#app/pages/billing/payments";

app.route("/billing", billingOverview);
app.route("/billing/payments", billingPayments);
```

```ts app/pages/billing/overview/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/billing/pages/overview";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({ data: load(req, res) });
}
```

```ehtml app/pages/billing/overview/template.ehtml
import "#app/shared/styles/page.css";
import type { OverviewData } from "@elements/billing/pages/overview";
import { Overview } from "@elements/billing/pages/overview/template";

<html lang="en" (
  data: OverviewData,
)>
  <head>
    <title>{data.title}</title>
  </head>
  <body>
    <Overview {data} links={{ payments: "/billing/payments" }} />
  </body>
</html>
```

The payments page is the same two files with `payments`, `PaymentsData` and
`<Payments {data} links={{ record: null }} />`. So is each of the other five
pages, with the page's name, its tag and its data type from "Pages". A link
written `null` is drawn as text with no link.

| Page | Route line | `links` the wrapper passes |
|---|---|---|
| `subscriptions` | `app.route("/billing/subscriptions", billingSubscriptions);` | None. The tag takes `{data}` alone. |
| `products` | `app.route("/billing/products", billingProducts);` | None. The tag takes `{data}` alone. |
| `payouts` | `app.route("/billing/payouts", billingPayouts);` | `{ record: null }` |
| `customers` | `app.route("/billing/customers", billingCustomers);` | `{ customer: null }` |
| `customer` | `app.route("/billing/customers/:id", billingCustomer);` | `{ customers: "/billing/customers" }`, or `{ customers: null }` in an app with no customers page. `:id` is the customer's id, a UUID. It replaces `customer: null` of the customers page with ``customer: (id: string) => `/billing/customers/${id}` ``. |

`record: null` of the payments and payouts pages is replaced by a function
that returns the address of the app's own page for a record's id, such as a
journal entry of `@elements/accounting-ledger` ("Pages" has the data).

### Menu

| Path | Label | Icon |
|---|---|---|
| `/billing` | Billing | `sparkles` |
| `/billing/payments` | Payments | `file-text` |

### Hooks

Billing does its job with `authorize` alone. The file below adds the hooks
that connect billing to `@elements/billing-stripe` and to
`@elements/accounting-ledger`, in an app that has installed both. The four
Stripe functions write a product or a price saved on the products page to
Stripe and link its row to the Stripe dashboard. `onPaid` posts each payment
to the ledger in the database transaction that records the payment, and the
three codes are accounts of the app's own chart.

```ts setup/packages.ts
import { session } from "@elements/app";
import * as ledger from "@elements/accounting-ledger";
import * as billing from "@elements/billing";
import * as billingStripe from "@elements/billing-stripe";

billing.configure({}, {
  authorize: () => session.isLoggedIn(),
  onProductSaved: billingStripe.pushProduct,
  onPriceSaved: billingStripe.pushPrice,
  productUrl: billingStripe.productUrl,
  priceUrl: billingStripe.priceUrl,
  onPaid: (payment) => {
    ledger.post({
      postedOn: payment.occurredAt.toISOString().slice(0, 10),
      memo: payment.description ?? "Payment",
      source: "billing.payment",
      sourceId: payment.id,
      lines: [
        { code: "1050", debitCents: payment.netCents, creditCents: 0 },
        { code: "5100", debitCents: payment.feeCents, creditCents: 0 },
        { code: "4000", debitCents: 0, creditCents: payment.grossCents },
      ],
    });
  },
});
```

`elements scaffold show saas` describes the saas scaffold, which uses this
package in `setup/packages.ts` and
`app/pages/billing/customers/template.ehtml`.

## Exports

From `@elements/billing`. Every function has the `@server` build tag, except
the three `@rpc` functions. `recordPayment`, `recordRefund`, `recordPayout`,
`upsertSubscription`, `cancelSubscription`, `changePayoutStatus` and
`currentPlan` return a promise. Every type is also exported from `@elements/billing/models`. In
each type below, a member marked `?` can be left out, a name that ends in
`Id` is a string (a UUID, except `vendorId`), a name that ends in `Cents` is
an integer and a name that ends in `At` is a `Date`.

| Function | Result |
|---|---|
| `upsertProduct(input)`, `upsertPrice(input)` | Adds a row, or changes the row with the same `id` or the same `vendor` and `vendorId`. A `ProductInput` is `{ name, description?, features?, active?, id?, vendor?, vendorId? }`, and its `features` replaces the list. A `PriceInput` is `{ productId, amountCents, interval?, currency?, active?, id?, vendor?, vendorId? }`: an `interval` left out is a price paid once, which `listPlans()` leaves out. |
| `upsertCustomer(input)` | Adds or changes a customer, found by `id`, then by `vendor` and `vendorId`, then by `userId`. A `CustomerInput` is `{ userId?, email?, name?, id?, vendor?, vendorId? }`. A field left out keeps its value. |
| `upsertSubscription(input)` | Adds a subscription, or changes the one with the same `id` or the same `vendor` and `vendorId`, and returns the `Subscription`. A `SubscriptionInput` is `{ customerId, status, priceId?, currentPeriodEndsAt?, startedAt?, trialEndsAt?, canceledAt?, endedAt?, quantity?, changedAt?, id?, vendor?, vendorId? }`. `status` is a `SubscriptionStatus`, `startedAt` is now and `quantity` is 1 on a new row. A field left out keeps its value, and a date passed as null is cleared. Writes a row of `billing.subscriptionChanges` when the status, price or quantity changed. It charges nobody. |
| `cancelSubscription(id, { at })` | Cancels the subscription with that `id` in billing's record and returns the `Subscription`. It passes `BillingAction.ManageSubscriptions` to `authorize` first. `at: "now"` ends it at once: `status` is `canceled`, and `canceledAt` and `endedAt` are now. `at: "periodEnd"` keeps its status, sets `canceledAt` to now and `endedAt` to its `currentPeriodEndsAt`, and throws a `ValidationError` for a subscription with no `currentPeriodEndsAt`, which has no period to end at. A `canceledAt` the row already has is kept. The row is written by `upsertSubscription` in one `db.tx()`: `billing.subscriptionChanges` gets a row for `at: "now"`, where the status changes. `at: "periodEnd"` writes no row of history, so the end is read from `endedAt`, and `recurringCents` counts nothing for the subscription from that moment. Both forms call `onSubscriptionChanged` and `onPlanChanged`. A subscription that is already canceled, or already set to end at its period's end when that is asked again, is returned as it is: nothing is written and no hook is called. Throws a `NotFoundError` when no subscription has the `id`. It calls no vendor: with `@elements/billing-stripe` the user cancels in Stripe's billing portal, or the app calls Stripe, and the webhook records the subscription as Stripe reports it. |
| `recordPayment(input)`, `recordRefund(input)`, `recordPayout(input)` | Records the row once per `vendor` and `vendorId`, calls the row's hook and returns `{ record, isNew }`. A second call with the same `vendor` and `vendorId` changes no row, calls no hook and returns the first row with `isNew: false`. No money moves. A `PaymentInput` is `{ vendor, vendorId, grossCents, subscriptionId?, customerId?, feeCents?, taxCents?, occurredAt?, currency?, description? }`: `grossCents` is what the buyer paid, tax included, `feeCents` is what the vendor kept, and a `customerId` left out is the subscription's customer. A `RefundInput` is `{ vendor, vendorId, paymentId, amountCents, occurredAt?, feeRefundedCents? }`. A `PayoutInput` is `{ vendor, vendorId, amountCents, occurredAt?, arrivalOn?, currency?, status? }`, with `arrivalOn` as `"2026-12-14"`. |
| `changePayoutStatus(id, status)` | Changes a payout's status and returns the payout. |
| `recordEvent(vendor, vendorId, kind)` | Marks a vendor event as handled. True the first time, false after that. |
| `currentPlan(userId)` | The user's running subscription with its product and price, or null. A `Plan` is `{ subscriptionId, customerId, productId, productName, priceId, amountCents, currency, interval, quantity, status, startedAt, trialEndsAt, currentPeriodEndsAt, canceledAt }`, where `interval`, `trialEndsAt`, `currentPeriodEndsAt` and `canceledAt` can be null. A subscription is running when its status is `trialing`, `active` or `pastDue` and `endedAt` is null or in the future. A subscription with no `priceId` is no plan. `currentPeriodEndsAt` is not read, so a period that ran out with no renewal is still a plan. |
| `customerFor(userId)` | The customer of that user, or null. |
| `listPlans()` | Every active price with an interval whose product is active, for a pricing page, the lowest amount first. A `PlanForSale` is `{ priceId, productId, name, description, features, amountCents, currency, interval }`: `name` and `description` are the product's, `description` can be null, `features` is a `string[]` and `interval` is `PriceInterval.Month` or `PriceInterval.Year`. |
| `monthlyRecurringRevenue()` | `{ monthlyCents, subscriptions, trials, currency }` over the subscriptions priced in the `currency` option. A `trialing` subscription is counted in `trials` alone. |
| `paymentsByMonth(months?, until?)` | One row per month, oldest first: `month`, `payments`, `grossCents`, `feeCents`, `netCents`, `refundedCents`. |
| `customerSince(id)` | The day a customer began: the earliest of their subscriptions, their payments and the day their row was added. |
| `listCustomerActivity(customerId)` | Every payment and refund of one customer, the newest first. The amounts of a refund are negative. |
| `listSubscriptionChanges(filter?)` | The rows of `billing.subscriptionChanges`, the oldest first. The filter has `subscriptionId`, `from` and `until`. |
| `listProducts()`, `listPrices(productId?)`, `listCustomers()`, `listSubscriptions(customerId?)`, `listPayments(limit?)`, `listRefunds(paymentId?)`, `listPayouts()` | The rows of each table. |
| `pagePayments(filter?)`, `pageSubscriptions(filter?)`, `pageCustomers(filter?)`, `pagePayouts(filter?)` | One page of `PAGE_SIZE` (25) rows with `total`, `page`, `pages` and `pageSize`. The filter has `text`, `state` or `status`, and `page`, counted from 1. |
| `findProduct(id)`, `findPrice(id)`, `findCustomer(id)`, `findSubscription(id)`, `findPayment(id)` | The row with that id. Throws a `NotFoundError` when no row has it. |
| `findProductByVendorId(vendor, vendorId)` and the same for price, customer, subscription, payment, refund and payout | The row, or undefined. |
| `findCustomerByUserId(userId)` | The customer, or undefined. |
| `billingOptions()` | The options with their defaults. |
| `listCatalog()` | Every product as a `CatalogProduct`: the `Product` with `url`, its address at the vendor or null, and `prices`, each a `Price` with its `url`. |
| `saveProduct(input)` (`@rpc`) | Adds a product, or with an `id` changes it. `input` is `{ id?, name, description, features, active }`. Returns the `CatalogProduct`. |
| `addPrice(input)` (`@rpc`) | Adds a price. `input` is `{ productId, amount, interval }`, with `amount` in dollars as typed, such as `"49.50"`. The amount of a price is never changed: archive the price and add another. |
| `setPriceActive(priceId, active)` (`@rpc`) | Archives or restores a price. `listPlans()` leaves out an archived price. A subscription to an archived price keeps running. |
| `dollarsToCents(amount)` | An amount typed in dollars as an integer of cents. `"$1,200.00"` is 120000. |
| `isPaying(status)`, `isRunning(status)` | True for `active` and `pastDue`. `isRunning` is also true for `trialing`. |
| `monthlyCents(amountCents, interval, quantity?)` | The price times the quantity for a monthly price, a twelfth of that for a yearly price, 0 with no interval. |
| `recurringCents(subscription, at?)` | `monthlyCents` of a paying subscription that has not ended at `at`, otherwise 0. `monthlyRecurringRevenue()` sums it, and it takes a row of `listSubscriptions()` or of `listSubscriptionChanges()`. |

The app cancels with `cancelSubscription`, in one of two forms:

- At the end of the paid period:
  `await billing.cancelSubscription(subscription.id, { at: "periodEnd" })`.
  `currentPlan` returns the plan, with `canceledAt` set, until `endedAt`,
  and null after it.
- At once: `await billing.cancelSubscription(subscription.id, { at: "now" })`.
  `currentPlan` returns null from that call on.

Templates, each exported as `@elements/billing/templates/<folder>`:

| Folder | Tag | Draws |
|---|---|---|
| `payment-list` | `PaymentList` | Payments as a table. Takes `recordsLabel`, `records` and `recordLink` for the column of the app's records. |
| `payout-list` | `PayoutList` | Payouts as a table, with the same three attributes. |
| `customer-list` | `CustomerList` | Customers as a table. `customerLink` is required: a function, or null for names with no link. |
| `subscription-list` | `SubscriptionList` | Subscriptions as a table, such as `2 × $50.00 per month`. |
| `product-card` | `ProductCard` | One product with its prices. |
| `revenue-summary`, `revenue-chart` | `RevenueSummary`, `RevenueChart` | Recurring revenue with the counts of paying subscriptions and trials, and payments by month. |
| `customer-subscriptions`, `customer-activity`, `customer-lifetime` | `CustomerSubscriptions`, `CustomerActivityList`, `CustomerLifetimeSummary` | The three parts of the customer page. |

## Hooks

Every hook is optional and can be `async`. Billing calls each `on` hook
inside the `db.tx()` that writes the row, so a hook that throws undoes
billing's row too. A `Payment`, `Refund`, `Payout`, `Subscription`,
`Product` or `Price` has its `id` and the columns of its table under
"Tables", with each `At` column as a `Date`. A `Payment` also has
`refundedCents` and `state`, and a `Product` has `features` and `kind`.

| Hook | Called |
|---|---|
| `authorize(action: BillingAction)` | Before every page's `load` and every function under "Permissions". Only `true` allows. With no hook, billing refuses every action. An error the hook throws, such as `AuthError`, reaches the caller unchanged. |
| `onPaid(payment: Payment)` | The first time a payment is recorded, with `grossCents`, `feeCents` and `netCents` set. Billing sends no receipt: an app that wants one schedules a job in this hook that calls `email()` of `@elements/app`, or `send` of `@elements/email`. |
| `onRefunded(refund: Refund, payment: Payment)` | The first time a refund is recorded. |
| `onPayout(payout: Payout)` | The first time a payout is recorded. |
| `onPayoutChanged({ payout, previousStatus })` | When `changePayoutStatus` changes a payout's status, so an app reverses what it posted for a payout that failed. |
| `onSubscriptionChanged(subscription: Subscription)` | When a subscription is added, and when its status, price, quantity or one of its dates changes. |
| `onPlanChanged({ userId, previous, current })` | When a write changes the result of `currentPlan(userId)`. `previous` and `current` are a `Plan` or null. The app creates what the user bought when `previous` is null, and takes it away when `current` is null. Not called for a customer whose `userId` is null. |
| `onProductSaved(product: Product)` | When the products page adds or changes a product. |
| `onPriceSaved(price: Price)` | When the products page adds, archives or restores a price. |
| `productUrl(product)`, `priceUrl(price)` | For each row of the products page. Returns the address of the row's page at the vendor, or null. |

`onPlanChanged` is called once when the user asks to cancel, with
`current.canceledAt` set, and again with `current` null when a write ends
the subscription. Billing runs no job, so when an `endedAt` written earlier
passes, `currentPlan` returns null and no hook is called.

## Pages

Each page is `@elements/billing/pages/<folder>`, which exports `load`, the
data type and the links type, and `@elements/billing/pages/<folder>/template`,
which exports the tag. Every `load` calls `authorize(BillingAction.Read)`
first.

| Folder | Tag | Data type | `links` members | Menu label and icon |
|---|---|---|---|---|
| `overview` | `<Overview>` | `OverviewData` | `payments: string` | Billing, `sparkles` |
| `payments` | `<Payments>` | `PaymentsData` | `record: ((id: string) => string) \| null` | Payments, `file-text` |
| `subscriptions` | `<Subscriptions>` | `SubscriptionsData` | none | Subscriptions, `refresh-cw` |
| `customers` | `<Customers>` | `CustomersData` | `customer: ((id: string) => string) \| null` | Customers, `user` |
| `customer` | `<Customer>` | `CustomerData` | `customers: string \| null` | none |
| `products` | `<Products>` | `ProductsData` | none | Products, `square` |
| `payouts` | `<Payouts>` | `PayoutsData` | `record: ((id: string) => string) \| null` | Payouts, `arrow-right` |

- The payments, subscriptions, customers and payouts pages show 25 rows a
  page. `load` reads `q` (the search), `status` and `page` from the query,
  and the filter form and the links to the other pages are queries on the
  address the browser is at.
- The customer page's `load` throws a `NotFoundError` when no customer has
  the id in `req.params.id`.
- To give each row of the payments or payouts page a record of the app's
  own, the app's route sets `recordsLabel`, the heading of the column, and
  `records` on the data before it passes the data to the template.
  `records` has a `RowRecord` (`{ id, text }`) by the row's id. The page
  writes `text`, as a link to `links.record(id)` when `record` is a
  function.
- Every page writes `data.title` as its heading, so an app that names a
  page differently passes `{ ...load(req, res), title: "Revenue" }`.

## Configuration

`configure(opts?: BillingOptions, hooks?: BillingHooks): void` is called
once, in `setup/packages.ts`.

| Option | Default | Meaning |
|---|---|---|
| `currency` | `"USD"` | The ISO 4217 code, in capitals, of a price or payment recorded without a currency. |

An app that keeps the option in `config.jsoc` writes
`billing: { currency: "EUR" }` and passes `config.billing` as the first
argument.

## Permissions

`BillingAction` is exported from `@elements/billing` and from
`@elements/billing/models`.

| Action | Functions that pass it to `authorize` |
|---|---|
| `BillingAction.Read` | The `load` of each of the seven pages |
| `BillingAction.Import` | `importNow` in `@elements/billing-stripe` |
| `BillingAction.ManageCatalog` | `saveProduct`, `addPrice`, `setPriceActive`. The products page shows no form and no button to a session this action refuses. |
| `BillingAction.ManageSubscriptions` | `cancelSubscription` |

`authorize(action)` is exported for a vendor package. It throws a
`ForbiddenError` unless the app's hook returns `true`. The other exported
functions, such as `recordPayment` and `currentPlan`, check no action: the
code that calls one decides who may.

## Tables

The tables are in the `billing` Postgres schema. Every table also has `id`,
`createdAt` and `updatedAt`.

| Table | Columns |
|---|---|
| `billing.products` | `name`, `description`, `active`, `vendor`, `vendorId` |
| `billing.productFeatures` | `productId`, `position`, `text`. One row per line of a product's feature list. |
| `billing.prices` | `productId`, `amountCents`, `currency`, `interval` (null for a price paid once), `active`, `vendor`, `vendorId` |
| `billing.customers` | `email`, `name`, `userId`, `vendor`, `vendorId` |
| `billing.subscriptions` | `customerId`, `priceId`, `status`, `startedAt`, `trialEndsAt`, `currentPeriodEndsAt`, `canceledAt`, `endedAt`, `quantity`, `vendor`, `vendorId` |
| `billing.subscriptionChanges` | `subscriptionId`, `occurredAt`, `status`, `amountCents`, `interval`, `currency`, `quantity`. One row when a subscription is added and one each time its status, price or quantity changes. A row is never changed. |
| `billing.payments` | `customerId`, `subscriptionId`, `occurredAt`, `grossCents`, `feeCents`, `taxCents`, `netCents` (generated: `grossCents - feeCents`), `currency`, `description`, `vendor`, `vendorId` |
| `billing.refunds` | `paymentId`, `occurredAt`, `amountCents`, `feeRefundedCents`, `vendor`, `vendorId` |
| `billing.payouts` | `occurredAt`, `arrivalOn`, `amountCents`, `currency`, `status`, `vendor`, `vendorId` |
| `billing.events` | `vendor`, `vendorId`, `kind`. One row per vendor event that was handled. |

- `vendor` is the vendor's name, such as `stripe`, and `vendorId` is the id
  of the record at that vendor. A product, price, customer or subscription
  the app made itself has both null. A payment, refund or payout always has
  both. No two rows of a table have the same `vendor` and `vendorId`.
- `customers.userId` is the id of the app's user, a UUID with no foreign
  key. The app fills it. No two customers have the same `userId`.
- `currency` is the ISO 4217 code in capitals, such as `USD`.
- Every foreign key has `on delete restrict`, except that a product's
  features and a subscription's changes are deleted with their parent.
- A payment of a subscription has the subscription's customer.
- A payment's refunded amount and state are computed from `billing.refunds`,
  and a product's kind from its prices. Neither is stored.

## Enums

Each enum is exported from `@elements/billing` and from
`@elements/billing/models`.

| TypeScript enum | Postgres type | Labels |
|---|---|---|
| `PriceInterval` | `billing.priceInterval` | `month`, `year` |
| `SubscriptionStatus` | `billing.subscriptionStatus` | `incomplete`, `trialing`, `active`, `pastDue`, `unpaid`, `paused`, `canceled` |
| `PayoutStatus` | `billing.payoutStatus` | `pending`, `inTransit`, `paid`, `canceled`, `failed` |
| `PaymentState` | none, computed from refunds | `succeeded`, `partiallyRefunded`, `refunded` |
| `ProductKind` | none, computed from prices | `oneTime`, `recurring` |
| `ActivityKind` | none, a row of `listCustomerActivity` | `payment`, `refund` |

`incomplete` is a subscription whose first payment has not gone through.
`trialing` pays nothing yet. `pastDue` has a failed payment that the vendor
is trying again. `unpaid` is open after the vendor stopped trying.

## Tests

`elements test` runs `src/test.ts` and the nine `src/*.test.ts` files. They
check the record, upsert and summary functions, the pages and their links,
`currentPlan` with `onPlanChanged`, both forms of `cancelSubscription`,
every label of each enum, every
constraint of the schema, that only `true` from `authorize` allows, and that
a hook that throws undoes billing's row.
