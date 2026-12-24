# @elements/billing

Billing records for an Elements app: products, prices, customers,
subscriptions, payments, refunds and payouts, with seven pages that list
them. Money is an integer number of cents.

## Integration

### Install

```bash Terminal
elements install @elements/billing
```

Billing bills nothing by itself. It records the rows it is given: it takes
no card, renews no subscription and calls no vendor. A vendor package such
as `@elements/billing-stripe` takes the payments and writes the rows.

### Config Keys

No key has to be set. `currency` defaults to `"USD"`: see Configuration.

### Setup

```ts setup/packages.ts
import { session } from "@elements/app";
import * as billing from "@elements/billing";

billing.configure({}, {
  authorize: () => session.isLoggedIn(),
});
```

`authorize` is required: billing allows an action only when it returns
`true`. Permissions lists the actions.

With no vendor package, the app records a subscription and each payment
itself. `plan` is a row of `listPlans()`, and `vendor` with `vendorId` is a
pair the app uses once.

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

Each other page is the same two files with its folder, and a tag and data
type named after the folder (`payments`, `<Payments>`, `PaymentsData`). A
link written `null` is drawn as text.

| Folder | Path | `links` |
|---|---|---|
| `payments` | `/billing/payments` | `{ record: null }` |
| `subscriptions` | `/billing/subscriptions` | none: the tag takes `{data}` alone |
| `products` | `/billing/products` | none |
| `payouts` | `/billing/payouts` | `{ record: null }` |
| `customers` | `/billing/customers` | `{ customer: null }`, or ``{ customer: (id: string) => `/billing/customers/${id}` }`` |
| `customer` | `/billing/customers/:id` | `{ customers: "/billing/customers" }`, or `{ customers: null }` |

### Menu

| Path | Label | Icon |
|---|---|---|
| `/billing` | Billing | `sparkles` |
| `/billing/payments` | Payments | `file-text` |

### Hooks

Every hook but `authorize` is optional: see Hooks. This file connects
billing to `@elements/billing-stripe` and `@elements/accounting-ledger`.
The four Stripe functions write a product or a price saved on the products
page to Stripe. `onPaid` posts each payment to the ledger, and the three
codes are accounts of the app's own chart.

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

`elements scaffold show saas` describes an app with `@elements/billing`.

## Exports

From `@elements/billing`. Every function has the `@server` build tag, except
the three `@rpc` functions. `recordPayment`, `recordRefund`, `recordPayout`,
`upsertSubscription`, `cancelSubscription`, `changePayoutStatus` and
`currentPlan` return a promise. Every type is also exported from
`@elements/billing/models`. An `Id` is a UUID string (`vendorId` is any
string), `Cents` is an integer and `At` is a `Date`.

| Function | Result |
|---|---|
| `upsertProduct(input)` | Adds a product, or changes the one with the same `id` or the same `vendor` and `vendorId`. Input: `{ name, description?, features?, active?, id?, vendor?, vendorId? }`. `features` replaces the list. |
| `upsertPrice(input)` | The same for a price. Input: `{ productId, amountCents, interval?, currency?, active?, id?, vendor?, vendorId? }`. With no `interval` the price is paid once, and `listPlans()` leaves it out. |
| `upsertCustomer(input)` | Adds or changes a customer, found by `id`, then by `vendor` and `vendorId`, then by `userId`. Input: `{ userId?, email?, name?, id?, vendor?, vendorId? }`. A field left out keeps its value. |
| `upsertSubscription(input)` | Adds or changes a subscription, found by `id` or by `vendor` and `vendorId`, and returns the `Subscription`. Input: `{ customerId, status, priceId?, currentPeriodEndsAt?, startedAt?, trialEndsAt?, canceledAt?, endedAt?, quantity?, changedAt?, id?, vendor?, vendorId? }`. On a new row `startedAt` is now and `quantity` is 1. A field left out keeps its value, and a date passed as null is cleared. Writes a row of `billing.subscriptionChanges` when the status, price or quantity changed. |
| `cancelSubscription(id, { at })` | Cancels in billing's record and returns the `Subscription`. `at: "now"` sets `status` to `canceled` and `canceledAt` and `endedAt` to now, and `currentPlan` returns null from that call on. `at: "periodEnd"` keeps the status, sets `canceledAt` to now and `endedAt` to `currentPeriodEndsAt`, and `currentPlan` returns the plan until `endedAt`. It throws a `ValidationError` with no `currentPeriodEndsAt` and a `NotFoundError` for an unknown `id`. Both forms call `onSubscriptionChanged` and `onPlanChanged`. A repeat of the same cancel writes nothing and calls no hook. It calls no vendor: with `@elements/billing-stripe` the user cancels in Stripe's billing portal, and the webhook records it. |
| `recordPayment(input)` | Records the row once per `vendor` and `vendorId`, calls `onPaid` and returns `{ record, isNew }`. A second call with the same pair changes no row, calls no hook and returns the first row with `isNew: false`. Input: `{ vendor, vendorId, grossCents, subscriptionId?, customerId?, feeCents?, taxCents?, occurredAt?, currency?, description? }`. `grossCents` is what the buyer paid, tax included, `feeCents` is what the vendor kept, and a `customerId` left out is the subscription's customer. |
| `recordRefund(input)` | The same, with `onRefunded`. Input: `{ vendor, vendorId, paymentId, amountCents, occurredAt?, feeRefundedCents? }`. |
| `recordPayout(input)` | The same, with `onPayout`. Input: `{ vendor, vendorId, amountCents, occurredAt?, arrivalOn?, currency?, status? }`, with `arrivalOn` as `"2026-12-14"`. |
| `changePayoutStatus(id, status)` | Changes a payout's status, calls `onPayoutChanged` and returns the payout. |
| `recordEvent(vendor, vendorId, kind)` | Marks a vendor event as received. True the first time, false after that. |
| `currentPlan(userId)` | The user's running subscription with its product and price, or null. A `Plan` has `subscriptionId`, `customerId`, `productId`, `productName`, `priceId`, `amountCents`, `currency`, `interval`, `quantity`, `status`, `startedAt` and, each a date or null, `trialEndsAt`, `currentPeriodEndsAt` and `canceledAt`. A subscription is running when its status is `trialing`, `active` or `pastDue` and `endedAt` is null or in the future. A subscription with no `priceId` is no plan. `currentPeriodEndsAt` is not read, so a period that ran out with no renewal is still a plan. |
| `customerFor(userId)` | The customer of that user, or null. |
| `listPlans()` | Every active price with an interval whose product is active, the lowest amount first. A `PlanForSale` is `{ priceId, productId, name, description, features, amountCents, currency, interval }`: `name` and `description` (or null) are the product's, and `features` is a `string[]`. |
| `monthlyRecurringRevenue()` | `{ monthlyCents, subscriptions, trials, currency }` over the subscriptions priced in the `currency` option. A `trialing` subscription is counted in `trials` alone. |
| `paymentsByMonth(months?, until?)` | One row per month, oldest first: `month`, `payments`, `grossCents`, `feeCents`, `netCents`, `refundedCents`. |
| `customerSince(id)` | The earliest of a customer's subscriptions, payments and the day their row was added. |
| `listCustomerActivity(customerId)` | Every payment and refund of one customer, the newest first. The amounts of a refund are negative. |
| `listSubscriptionChanges(filter?)` | The rows of `billing.subscriptionChanges`, the oldest first. The filter has `subscriptionId`, `from` and `until`. |
| `listProducts()`, `listPrices(productId?)`, `listCustomers()`, `listSubscriptions(customerId?)`, `listPayments(limit?)`, `listRefunds(paymentId?)`, `listPayouts()` | The rows of each table. |
| `pagePayments(filter?)`, `pageSubscriptions(filter?)`, `pageCustomers(filter?)`, `pagePayouts(filter?)` | One page of `PAGE_SIZE` (25) rows with `total`, `page`, `pages` and `pageSize`. The filter has `text`, `state` or `status`, and `page`, counted from 1. |
| `findProduct(id)`, `findPrice(id)`, `findCustomer(id)`, `findSubscription(id)`, `findPayment(id)` | The row. Throws a `NotFoundError` for an unknown id. |
| `findProductByVendorId(vendor, vendorId)` and the same for price, customer, subscription, payment, refund and payout; `findCustomerByUserId(userId)` | The row, or undefined. |
| `billingOptions()` | The options with their defaults. |
| `listCatalog()` | Every product as a `CatalogProduct`: the `Product` with `url`, its address at the vendor or null, and `prices`, each a `Price` with its `url`. |
| `saveProduct(input)` (`@rpc`) | Adds a product, or with an `id` changes it. Input: `{ id?, name, description, features, active }`. Returns the `CatalogProduct`. |
| `addPrice(input)` (`@rpc`) | Adds a price. Input: `{ productId, amount, interval }`, with `amount` in dollars as typed, such as `"49.50"`. The amount of a price is never changed: archive the price and add another. |
| `setPriceActive(priceId, active)` (`@rpc`) | Archives or restores a price. A subscription to an archived price keeps running. |
| `dollarsToCents(amount)` | An amount typed in dollars as an integer of cents. `"$1,200.00"` is 120000. |
| `isPaying(status)`, `isRunning(status)` | True for `active` and `pastDue`. `isRunning` is also true for `trialing`. |
| `monthlyCents(amountCents, interval, quantity?)` | The price times the quantity for a monthly price, a twelfth of that for a yearly price, 0 with no interval. |
| `recurringCents(subscription, at?)` | `monthlyCents` of a paying subscription that has not ended at `at`, otherwise 0. It takes a row of `listSubscriptions()` or of `listSubscriptionChanges()`. |

Templates, each exported as `@elements/billing/templates/<folder>`:

| Folder | Tag | Draws |
|---|---|---|
| `payment-list`, `payout-list` | `PaymentList`, `PayoutList` | A table. `recordsLabel`, `records` and `recordLink` add the column of the app's records. |
| `customer-list` | `CustomerList` | A table. `customerLink` is required: a function, or null. |
| `subscription-list` | `SubscriptionList` | A table. |
| `product-card` | `ProductCard` | One product with its prices. |
| `revenue-summary`, `revenue-chart` | `RevenueSummary`, `RevenueChart` | Recurring revenue with the counts of paying subscriptions and trials, and payments by month. |
| `customer-subscriptions`, `customer-activity`, `customer-lifetime` | `CustomerSubscriptions`, `CustomerActivityList`, `CustomerLifetimeSummary` | The three parts of the customer page. |

## Hooks

Each hook can be `async`. Billing calls each `on` hook inside the `db.tx()`
that writes the row, so a hook that throws undoes billing's row too. Each
row type has its `id` and the columns of its table. A `Payment` also has
`refundedCents` and `state`, and a `Product` has `features` and `kind`,
all computed and not stored.

| Hook | Called |
|---|---|
| `authorize(action: BillingAction)` | Before every page's `load` and every function under Permissions. Only `true` allows. With no hook, billing refuses every action. An error the hook throws, such as `AuthError`, reaches the caller unchanged. |
| `onPaid(payment: Payment)` | The first time a payment is recorded. Billing sends no receipt: an app that wants one schedules a job in this hook that sends the email. |
| `onRefunded(refund: Refund, payment: Payment)` | The first time a refund is recorded. |
| `onPayout(payout: Payout)` | The first time a payout is recorded. |
| `onPayoutChanged({ payout, previousStatus })` | When `changePayoutStatus` changes a payout's status, so an app reverses what it posted for a payout that failed. |
| `onSubscriptionChanged(subscription: Subscription)` | When a subscription is added, and when its status, price, quantity or one of its dates changes. |
| `onPlanChanged({ userId, previous, current })` | When a write changes the result of `currentPlan(userId)`. `previous` and `current` are a `Plan` or null. The app creates what the user bought when `previous` is null, and takes it away when `current` is null. It is called once when the user asks to cancel, with `current.canceledAt` set, and again with `current` null when a write ends the subscription. Not called for a customer whose `userId` is null. |
| `onProductSaved(product: Product)` | When the products page adds or changes a product. |
| `onPriceSaved(price: Price)` | When the products page adds, archives or restores a price. |
| `productUrl(product)`, `priceUrl(price)` | For each row of the products page. Returns the address of the row's page at the vendor, or null. |

Billing runs no job, so when an `endedAt` written earlier passes,
`currentPlan` returns null and no hook is called.

## Pages

`@elements/billing/pages/<folder>` exports `load`, the data type and the
links type, and `@elements/billing/pages/<folder>/template` exports the tag.

| Folder | `links` members | Menu label and icon |
|---|---|---|
| `overview` | `payments: string` | Billing, `sparkles` |
| `payments` | `record: ((id: string) => string) \| null` | Payments, `file-text` |
| `subscriptions` | none | Subscriptions, `refresh-cw` |
| `customers` | `customer: ((id: string) => string) \| null` | Customers, `user` |
| `customer` | `customers: string \| null` | none |
| `products` | none | Products, `square` |
| `payouts` | `record: ((id: string) => string) \| null` | Payouts, `arrow-right` |

- The payments, subscriptions, customers and payouts pages show 25 rows a
  page. `load` reads `q`, `status` and `page` from the query.
- The customer page's `load` throws a `NotFoundError` when no customer has
  the id in `req.params.id`.
- To give each row of the payments or payouts page a record of the app's
  own, such as a journal entry of `@elements/accounting-ledger`, the app's
  route sets `recordsLabel`, the heading of the column, and `records` on the
  data. `records` has a `RowRecord` (`{ id, text }`) by the row's id, and
  `links.record(id)` returns the address of the record's page.
- Every page writes `data.title` as its heading, so an app that names a
  page differently passes `{ ...load(req, res), title: "Revenue" }`.

## Configuration

`configure(opts?: BillingOptions, hooks?: BillingHooks): void` is called
once, in `setup/packages.ts`.

| Option | Default | Meaning |
|---|---|---|
| `currency` | `"USD"` | The ISO 4217 code, in capitals, of a price or payment recorded without a currency. In `config.jsoc` it is `billing: { currency: "EUR" }`, passed as `config.billing`. |

## Permissions

| `BillingAction` | Functions that pass it to `authorize` |
|---|---|
| `Read` | The `load` of each of the seven pages |
| `Import` | `importNow` in `@elements/billing-stripe` |
| `ManageCatalog` | `saveProduct`, `addPrice`, `setPriceActive`. The products page shows no form to a session this action refuses. |
| `ManageSubscriptions` | `cancelSubscription` |

`authorize(action)` is exported for a vendor package and throws a
`ForbiddenError` unless the hook returns `true`. Every other exported
function, such as `recordPayment` and `currentPlan`, checks no action.

## Tables

Schema `billing`. Every table also has `id`, `createdAt` and `updatedAt`.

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
| `billing.events` | `vendor`, `vendorId`, `kind`. One row per vendor event received. |

- `vendor` is the vendor's name, such as `stripe`, and `vendorId` is the id
  of the record at that vendor. A product, price, customer or subscription
  the app made itself has both null. A payment, refund or payout always has
  both. The pair is unique in each table.
- `customers.userId` is the id of the app's user, unique, with no foreign
  key.
- Every foreign key has `on delete restrict`, except that a product's
  features and a subscription's changes are deleted with their parent.

## Enums

| TypeScript enum | Postgres type | Labels |
|---|---|---|
| `PriceInterval` | `billing.priceInterval` | `month`, `year` |
| `SubscriptionStatus` | `billing.subscriptionStatus` | `incomplete` (the first payment has not gone through), `trialing`, `active`, `pastDue` (the vendor is trying a failed payment again), `unpaid` (the vendor stopped trying), `paused`, `canceled` |
| `PayoutStatus` | `billing.payoutStatus` | `pending`, `inTransit`, `paid`, `canceled`, `failed` |
| `PaymentState` | none, computed from refunds | `succeeded`, `partiallyRefunded`, `refunded` |
| `ProductKind` | none, computed from prices | `oneTime`, `recurring` |
| `ActivityKind` | none, a row of `listCustomerActivity` | `payment`, `refund` |

## Tests

`elements test` runs `src/test.ts` and the nine `src/*.test.ts` files.
