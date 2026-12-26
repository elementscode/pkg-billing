![The billing overview: monthly recurring revenue, payments this month and net after fees, a chart of payments by month, and the latest payments.](.github/billing.png)

# @elements/billing

Billing records for an Elements app: products, prices, customers,
subscriptions, payments, refunds and payouts, with seven pages that list
them for staff and four pages for a customer: the plans, subscribe, their
subscription and a test checkout. Money is an integer number of cents.

Install [Elements](https://elements.dev), then add this package to your app:

```bash Terminal
elements install @elements/billing
```

Or tell your agent to add `@elements/billing` to your app.

With a vendor package such as `@elements/billing-stripe`, the vendor takes
each payment and bills each renewal, and the package writes the rows. In
development, billing's test checkout records a subscription with one click,
and a job renews it each period.

## Integration

### Install

```bash Terminal
elements install @elements/billing
```

### Config Keys

No key has to be set. `currency` defaults to `"USD"`: see Configuration.

### Setup

```ts setup/packages.ts
import { session } from "@elements/app";
import * as auth from "@elements/auth";
import * as billing from "@elements/billing";
import { BillingAction, BillingRequest } from "@elements/billing/models";

/** @server */
export function authorizeBilling(action: BillingAction, about: BillingRequest): boolean {
  switch (action) {
    case BillingAction.Read:
    case BillingAction.Import:
    case BillingAction.ManageCatalog:
    case BillingAction.ManageSubscriptions:
      auth.requireRoles(["finance"]);

      return true;

    case BillingAction.ManageOwnSubscription:
      return auth.requireUser().id === about.userId;

    default:
      return false;
  }
}

billing.configure({}, {
  authorize: authorizeBilling,
  currentUserId: () => (session.isLoggedIn() ? session.userId() : null),
});
```

`authorize` is the one required hook, and Permissions lists its actions.
This one allows the staff actions to a user with the `finance` role of
`@elements/auth`, and a customer's own subscription to the signed-in user
it belongs to. An app with no payment vendor passes no `checkout` hook. In development
its subscribe page leads to the test checkout page. On a deploy machine
`startCheckout` throws a `NoPaymentProviderError` and the test checkout
page is a 404.

### Routes

```ts index.ts
import { RenewTestSubscriptionsJob } from "@elements/billing";
import billingOverview from "#app/pages/billing/overview";
import billingPayments from "#app/pages/billing/payments";

app.route("/billing", billingOverview);
app.route("/billing/payments", billingPayments);
app.cron("every 1h", "renew test subscriptions", () => new RenewTestSubscriptionsJob().schedule());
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
import "./style.css";
import type { OverviewData } from "@elements/billing/pages/overview";
import { Overview } from "@elements/billing/pages/overview/template";

<html lang="en" (data: OverviewData)>
  <head><title>{data.title}</title></head>
  <body>
    <Overview {data} links={{ payments: "/billing/payments" }} />
  </body>
</html>
```

```css app/pages/billing/overview/style.css
@import "#app/shared/styles/page.css";
```

Each other page is the same three files with its folder, and a tag and data
type named after the folder (`my-subscription`, `<MySubscription>`,
`MySubscriptionData`). A link written `null` is drawn as text. The last
four pages are the customer's.

| Folder | Path | `links` |
|---|---|---|
| `payments` | `/billing/payments` | `{ record: null }`, or a function `(id: string) => string` |
| `subscriptions` | `/billing/subscriptions` | none: the tag takes `{data}` alone |
| `products` | `/billing/products` | none |
| `payouts` | `/billing/payouts` | the same as `payments` |
| `customers` | `/billing/customers` | `{ customer: null }`, or ``{ customer: (id: string) => `/billing/customers/${id}` }`` |
| `customer` | `/billing/customers/:id` | `{ customers: "/billing/customers" }`, or `{ customers: null }` |
| `plans` | `/plans` | ``{ subscribe: (priceId) => `/subscribe/${priceId}`, subscription: "/subscription" }``, or `subscription: null` |
| `subscribe` | `/subscribe/:id` | ``{ plans: "/plans", subscribe: (priceId, quantity) => `/subscribe/${priceId}?quantity=${quantity}`, signIn: (priceId, quantity) => `/signin?next=/subscribe/${priceId}`, testCheckout: (priceId, quantity) => `/checkout/test/${priceId}?quantity=${quantity}`, subscription: "/subscription" }``. `plans` can be null. `signIn` is the app's sign-in page, with the way back that page reads. |
| `test-checkout` | `/checkout/test/:id` | ``{ paid: "/subscription", canceled: (priceId, quantity) => `/subscribe/${priceId}?quantity=${quantity}` }`` |
| `my-subscription` | `/subscription` | `{ plans: "/plans" }`, or `{ plans: null }` |

### Menu

| Path | Label | Icon |
|---|---|---|
| `/plans` | Plans | `sparkles` |
| `/subscription` | Subscription | `refresh-cw` |
| `/billing` | Billing | `sparkles` |
| `/billing/payments` | Payments | `file-text` |
| `/billing/subscriptions` | Subscriptions | `refresh-cw` |
| `/billing/customers` | Customers | `user` |
| `/billing/products` | Products | `square` |
| `/billing/payouts` | Payouts | `arrow-right` |

### Hooks

This file posts each payment, refund and payout billing records to
`@elements/accounting-ledger`. `authorizeBilling` is the function Setup
shows. The hooks a vendor package fills are in `@elements/billing-stripe`'s
README.

```ts setup/packages.ts
import * as ledger from "@elements/accounting-ledger";
import * as billing from "@elements/billing";

const day = (at: Date) => at.toISOString().slice(0, 10);

billing.configure({}, {
  authorize: authorizeBilling,
  onPaid: (payment) => {
    ledger.postPayment({
      source: "billing.payment",
      sourceId: payment.id,
      postedOn: day(payment.occurredAt),
      memo: payment.description ?? "Payment",
      grossCents: payment.grossCents,
      feeCents: payment.feeCents,
      taxCents: payment.taxCents,
    });
  },
  onRefunded: (refund) => {
    ledger.postRefund({
      source: "billing.refund",
      sourceId: refund.id,
      postedOn: day(refund.occurredAt),
      memo: "Refund",
      amountCents: refund.amountCents,
      feeRefundedCents: refund.feeRefundedCents,
    });
  },
  onPayout: (payout) => {
    ledger.postPayout({
      source: "billing.payout",
      sourceId: payout.id,
      postedOn: day(payout.occurredAt),
      memo: "Payout",
      amountCents: payout.amountCents,
    });
  },
});
```

`elements scaffold show saas` describes an app with `@elements/billing`.

### Sample Data

`elements run app/scripts/sample.ts` runs this file, and `billing.sample()`
writes eight months of customers, subscriptions and payments in development
only:

```ts app/scripts/sample.ts
import "../../setup";
import * as billing from "@elements/billing";

async function main(): Promise<void> {
  console.log(await billing.sample());
  process.exit(0);
}

main();
```

Everything an app must do is above. What follows is reference: read a section when you need it.

## Exports

From `@elements/billing`. Every function has the `@server` build tag, except
the functions marked `@rpc`. The functions named `record…`, `cancel…`,
`resume…`, `change…` and `renew…`, and `upsertSubscription`, `sample`,
`currentPlan` and the six `@rpc` functions of the customer pages, return a
promise. Every type is also exported from
`@elements/billing/models`. An `Id` is a UUID string (`vendorId` is any
string), `Cents` is an integer and `At` is a `Date`.

| Function | Result | Access |
|---|---|---|
| `upsertProduct(input)` | Adds a product, or changes the one with the same `id` or the same `vendor` and `vendorId`. Input: `{ name, description?, features?, active?, trialDays?, id?, vendor?, vendorId? }`. `features` replaces the list. | the caller authorizes |
| `upsertPrice(input)` | The same for a price. Input: `{ productId, amountCents, interval?, currency?, active?, id?, vendor?, vendorId? }`. With no `interval` the price is paid once, and `listPlans()` leaves it out. | the caller authorizes |
| `upsertCustomer(input)` | Adds or changes a customer, found by `id`, then by `vendor` and `vendorId`, then by `userId`. Input: `{ userId?, email?, name?, id?, vendor?, vendorId? }`. A field left out keeps its value. `email` is one address of at most 254 characters, and any other text is treated as left out. | the caller authorizes |
| `upsertSubscription(input)` | Adds or changes a subscription, found by `id` or by `vendor` and `vendorId`, and returns the `Subscription`. Input: `{ customerId, status, priceId?, currentPeriodEndsAt?, startedAt?, trialEndsAt?, canceledAt?, endedAt?, quantity?, changedAt?, id?, vendor?, vendorId? }`. On a new row `startedAt` is now and `quantity` is 1. A field left out keeps its value, and a date passed as null is cleared. | the caller authorizes |
| `cancelSubscription(id, { at })` | Cancels in billing's record, calls no vendor and returns the `Subscription`. `at: "now"` sets `status` to `canceled` and `canceledAt` and `endedAt` to now. `at: "periodEnd"` keeps the status, sets `canceledAt` to now and `endedAt` to `currentPeriodEndsAt`, and throws a `ValidationError` when that is null. A repeat of the same cancel writes nothing and calls no hook. | checks access itself |
| `resumeSubscription(id)`, `changeSubscriptionPlan(id, priceId, quantity)` | Each returns the `Subscription` and calls no vendor. The first undoes a cancel at the period's end by clearing `canceledAt` and `endedAt`. The second moves the subscription to another price or quantity at once: nothing is charged, and the paid period keeps its end. Both throw a `ValidationError` for a subscription that is canceled or has ended. | `resumeSubscription` checks access itself. For `changeSubscriptionPlan` the caller authorizes. |
| `recordPayment(input)` | Records the row once per `vendor` and `vendorId`, calls `onPaid` and returns `{ record, isNew }`. A second call with the same pair returns the first row with `isNew: false` and calls no hook. Input: `{ vendor, vendorId, grossCents, subscriptionId?, customerId?, feeCents?, taxCents?, occurredAt?, currency?, description? }`. `grossCents` is what the buyer paid, tax included, `feeCents` is what the vendor kept, and a `customerId` left out is the subscription's customer. | the caller authorizes |
| `recordRefund(input)` | The same, with `onRefunded`. Input: `{ vendor, vendorId, paymentId, amountCents, occurredAt?, feeRefundedCents? }`. | the caller authorizes |
| `recordPayout(input)` | The same, with `onPayout`. Input: `{ vendor, vendorId, amountCents, occurredAt?, arrivalOn?, currency?, status? }`, with `arrivalOn` as `"2026-12-14"`. | the caller authorizes |
| `changePayoutStatus(id, status)` | Changes a payout's status, calls `onPayoutChanged` and returns the payout. | the caller authorizes |
| `recordEvent(vendor, vendorId, kind)` | Marks a vendor event as received. True the first time, false after that. | the caller authorizes |
| `startCheckout`, `payTestCheckout` and `switchPlan`, each `(priceId, quantity?)`, `cancelOwnSubscription()`, `resumeOwnSubscription()`, `manageAtVendor()` (each `@rpc`) | What the customer pages call for the signed-in user. `startCheckout` writes no row and returns `{ vendorUrl }`: the address the `checkout` hook returned, or null with no hook. It throws a `ValidationError` for a user who has a plan and a `NoPaymentProviderError` on a deploy machine with no hook. `payTestCheckout` calls `recordTestCheckout`. `switchPlan`, `cancelOwnSubscription` (at the period's end) and `resumeOwnSubscription` throw a `ValidationError` for a subscription a vendor other than `test` bills. `switchPlan` and `resumeOwnSubscription` charge nothing, so they run while `testCheckoutOpen()` is true and throw a `ForbiddenError` anywhere else, where staff make the change with `changeSubscriptionPlan` or `resumeSubscription`. `payTestCheckout`, `switchPlan`, `cancelOwnSubscription` and `resumeOwnSubscription` return the user's `Plan`, and `manageAtVendor` what `manageUrl` returned. | checks access itself |
| `recordTestCheckout(request, now?)` | Records a test checkout for `{ userId, email, priceId, quantity }` and returns `{ record, isNew }` with the `Subscription`: the user's customer, an `active` subscription whose first period starts at `now`, and that period's payment with no fee, both with the vendor `test`. A user who has a plan gets that plan's subscription with `isNew: false`. It throws a `ForbiddenError` when `testCheckoutOpen()` is false. | the caller authorizes |
| `testCheckoutOpen()` | True when the app passed no `checkout` hook and does not run on a deploy machine. | reads no data |
| `renewTestSubscriptions(now?)`, `RenewTestSubscriptionsJob` | Renews each subscription whose vendor is `test`, as of `now`, and returns `{ renewed, converted, ended }`. A period that passed gets a payment dated at its end and the next `currentPeriodEndsAt`, a trial that ended becomes `active` with its first payment, and a subscription whose `endedAt` passed becomes `canceled`, with `onPlanChanged` called. A second run at the same `now`, or a run when `testCheckoutOpen()` is false, changes no row. The job's `run()` calls it. | the caller authorizes |
| `sample(options?)` | Writes a sample history through the functions above, so each hook is called, and returns a count of each kind of row. Options: `{ customers = 22, months = 8, today?, users? }`. `today` is the history's last day as `"2026-12-24"`, the server's day when left out. `users` is ids of users, who become the first customers. Every subscription and payment has the vendor `test`. A second call writes nothing, and on a deploy machine it throws a `ForbiddenError`. | the caller authorizes |
| `currentPlan(userId)` | The user's running subscription with its product and price as a `Plan`, or null. A subscription is running when it has a `priceId`, its status is `trialing`, `active` or `pastDue`, and `endedAt` is null or in the future. `currentPeriodEndsAt` is not read, so a period that ran out with no renewal is still a plan. | the caller authorizes |
| `customerFor(userId)` | The customer of that user, or null. | the caller authorizes |
| `listPlans()` | Every active price with an interval whose product is active, the lowest amount first, each a `PlanForSale` with the product's `name`, `description` and `features`. | the caller authorizes |
| `findPlanForSale(priceId)`, `planChoices(plans)` | The row of `listPlans()` with that price, or undefined. The rows as one `PlanChoice` for each product, with its `monthly` and `yearly` row or null. | For `findPlanForSale` the caller authorizes. `planChoices` reads no data. |
| `monthlyRecurringRevenue()` | `{ monthlyCents, subscriptions, trials, currency }` over the subscriptions priced in the `currency` option. A `trialing` subscription is counted in `trials` alone. | the caller authorizes |
| `paymentsByMonth(months?, until?)` | One row per month, oldest first: `month`, `payments`, `grossCents`, `feeCents`, `netCents`, `refundedCents`. | the caller authorizes |
| `customerSince(id)` | The earliest of a customer's subscriptions, payments and the day their row was added. | the caller authorizes |
| `listCustomerActivity(customerId, limit?)` | Every payment and refund of one customer, the newest first, or the newest `limit` of them. The amounts of a refund are negative. | the caller authorizes |
| `listSubscriptionChanges(filter?)` | The rows of `billing.subscriptionChanges`, the oldest first. The filter has `subscriptionId`, `from` and `until`. | the caller authorizes |
| `listProducts()`, `listPrices(productId?)`, `listCustomers()`, `listSubscriptions(customerId?)`, `listPayments(limit?)`, `listRefunds(paymentId?)`, `listPayouts()` | The rows of each table. | the caller authorizes |
| `pagePayments(filter?)`, `pageSubscriptions(filter?)`, `pageCustomers(filter?)`, `pagePayouts(filter?)` | One page of `PAGE_SIZE` (25) rows with `total`, `page`, `pages` and `pageSize`. The filter has `text`, `state` or `status`, and `page`, counted from 1. | the caller authorizes |
| `findProduct(id)`, `findPrice(id)`, `findCustomer(id)`, `findSubscription(id)`, `findPayment(id)` | The row. Throws a `NotFoundError` for an unknown id. | the caller authorizes |
| `findProductByVendorId(vendor, vendorId)` and the same for price, customer, subscription, payment, refund and payout; `findCustomerByUserId(userId)` | The row, or undefined. | the caller authorizes |
| `listCatalog()` | Every product as a `CatalogProduct`: the `Product` with `url`, its address at the vendor or null, and `prices`, each a `Price` with its `url`. | the caller authorizes |
| `saveProduct(input)` (`@rpc`) | Adds a product, or with an `id` changes it. Input: `{ id?, name, description, features, active, trialDays? }`, with `trialDays` as typed, `""` for no trial. Returns the `CatalogProduct`. | checks access itself |
| `addPrice(input)` (`@rpc`) | Adds a price. Input: `{ productId, amount, interval }`, with `amount` in dollars as typed, such as `"49.50"`. The amount of a price is never changed: archive the price and add another. | checks access itself |
| `setPriceActive(priceId, active)` (`@rpc`) | Archives or restores a price. A subscription to an archived price keeps running. | checks access itself |
| `dollarsToCents(amount)` | An amount typed in dollars as an integer of cents. `"$1,200.00"` is 120000. | reads no data |
| `isPaying(status)`, `isRunning(status)` | True for `active` and `pastDue`. `isRunning` is also true for `trialing`. | reads no data |
| `monthlyCents(amountCents, interval, quantity?)` | The price times the quantity for a monthly price, a twelfth of that for a yearly price, 0 with no interval. | reads no data |
| `recurringCents(subscription, at?)` | `monthlyCents` of a paying subscription that has not ended at `at`, otherwise 0. It takes a row of `listSubscriptions()` or of `listSubscriptionChanges()`. | reads no data |

`@elements/billing/templates/<folder>` exports each template the staff
pages are made of, its tag the folder's name in PascalCase: `payment-list`,
`payout-list`, `customer-list`, `subscription-list`, `product-card`,
`revenue-summary`, `revenue-chart`, `customer-subscriptions`,
`customer-activity` (`CustomerActivityList`) and `customer-lifetime`
(`CustomerLifetimeSummary`). `PaymentList` and `PayoutList` take
`recordsLabel`, `records` and `recordLink`, and `CustomerList` requires
`customerLink`: a function, or null.

## Hooks

Each hook can be `async`. Billing calls each `on` hook inside the `db.tx()`
that writes the row, so a hook that throws undoes billing's row too. A row
type has its `id` and its table's columns. A `Payment` also has
`refundedCents` and `state`, and a `Product` `features` and `kind`.

| Hook | Called |
|---|---|
| `authorize(action: BillingAction, about: { userId: string \| null })` | Before every page's `load` and every function under Permissions. Only `true` allows, and with no hook every action is refused. An error the hook throws reaches the caller unchanged. With nobody signed in billing throws `AuthError`, which an app's guard sends to sign in, and does not call the hook. `about.userId` is the signed-in user for `ManageOwnSubscription`, and null for every other action. |
| `currentUserId()`, `currentUserEmail()` | By the customer pages and their functions. Each returns the signed-in user's id or email, or null. With no `currentUserId`, every visitor is signed out. The email is saved on the user's customer. |
| `checkout({ userId, email, priceId, quantity, trialDays })` | By `startCheckout`. Returns the address of the vendor's checkout: a vendor package's checkout function is passed here, with the addresses the app builds for the vendor to return the browser to. `trialDays` is the trial the vendor starts, or null. With this hook the test checkout is closed. |
| `manageUrl(userId)` | When the subscription or subscribe page loads for a subscription a vendor bills, and when its Manage billing button is pressed. Returns the address of the user's page at the vendor, or null. |
| `onPaid(payment: Payment)` | The first time a payment is recorded. Billing sends no receipt: an app that wants one schedules a job in this hook that sends the email. |
| `onRefunded(refund: Refund, payment: Payment)` | The first time a refund is recorded. |
| `onPayout(payout: Payout)` | The first time a payout is recorded. |
| `onPayoutChanged({ payout, previousStatus })` | When `changePayoutStatus` changes a payout's status, so an app reverses what it posted for a payout that failed. |
| `onSubscriptionChanged(subscription: Subscription)` | When a subscription is added, and when its status, price, quantity or one of its dates changes. |
| `onPlanChanged({ userId, previous, current })` | When a write changes the result of `currentPlan(userId)`. `previous` and `current` are a `Plan` or null. The app creates what the user bought when `previous` is null, and takes it away when `current` is null. A cancel calls it with `current.canceledAt` set, and the write that ends the subscription with `current` null. Not called for a customer whose `userId` is null. |
| `onProductSaved(product: Product)` | When the products page adds or changes a product. |
| `onPriceSaved(price: Price)` | When the products page adds, archives or restores a price. |
| `productUrl(product)`, `priceUrl(price)` | For each row of the products page. Returns the address of the row's page at the vendor, or null. |

For a subscription whose vendor is not `test`, no job runs: when its
`endedAt` passes, `currentPlan` returns null and no hook is called until
the vendor package writes the end.

## Pages

`@elements/billing/pages/<folder>` exports `load`, the data type and the
links type, and `@elements/billing/pages/<folder>/template` exports the tag.
Routes lists the folders with their `links`.

- The `load` of the payments, subscriptions, customers and payouts pages
  reads `q`, `status` and `page` from the query.
- The customer page's `load` throws a `NotFoundError` when no customer has
  the id in `req.params.id`.
- To give each row of the payments or payouts page a record of the app's
  own, such as a journal entry, the app's route sets `recordsLabel`, the
  heading of the column, and `records` on the data. `records` has a
  `RowRecord` (`{ id, text }`) by the row's id, and `links.record(id)`
  returns the address of the record's page.
- Every page writes `data.title` as its heading, so an app that names a
  page differently passes `{ ...load(req, res), title: "Revenue" }`.
- The plans page needs no sign-in. `interval=year` in the query shows the
  yearly prices. An app's route sets three members of its data, null from
  `load`: `intro`, `unit` and `recommendedProductId`, the product marked
  Recommended, which has the page's one filled button.
- The subscribe and test checkout pages read the price from
  `req.params.id` and `quantity` from the query, and throw a
  `NotFoundError` for a price that is not sold. The subscribe page sends a
  visitor to `links.signIn`, and switches the plan of a user who has one,
  with that plan's quantity when the query names none. Its back link reads
  `data.backText`.
- An app that sells by the seat sets `quantityLabel: "Seats"` and
  `unit: "seat"` on the data of the subscribe, test checkout and
  subscription pages. The subscribe page then asks how many, and a price
  reads "$299 a seat, each month".
- For a subscription a vendor bills, the subscribe and subscription pages
  have a Manage billing button when `manageUrl` returns an address, and
  otherwise the line `data.vendorNote`, which an app's route replaces.
- A product's `trialDays`, edited on the products page, is the trial a new
  subscription starts with. The customer pages say "14 day trial", the test
  checkout starts the subscription `trialing` with no payment, and
  `renewTestSubscriptions` records the first payment when the trial ends.
  A user whose earlier subscription to the product has a `trialEndsAt` gets
  no second trial.

## Configuration

`configure(opts?: BillingOptions, hooks?: BillingHooks): void` is called
once, in `setup/packages.ts`.

| Option | Default | Meaning |
|---|---|---|
| `currency` | `"USD"` | The ISO 4217 code, in capitals, of a price or payment recorded without a currency. In `config.jsoc` it is `billing: { currency: "EUR" }`, passed as `config.billing`. |

## Permissions

| `BillingAction` | Functions that pass it to `authorize` |
|---|---|
| `Read` | The `load` of each of the seven staff pages |
| `Import` | `importNow` in `@elements/billing-stripe` |
| `ManageCatalog` | `saveProduct`, `addPrice`, `setPriceActive`. Each also passes `Read`, because it returns the product as the products page shows it. The products page shows no form to a session this action refuses. |
| `ManageSubscriptions` | `cancelSubscription`, `resumeSubscription` |
| `ManageOwnSubscription` | The `load` of the subscription and test checkout pages, the `load` of the subscribe page for a signed-in user, and the six `@rpc` functions of the customer pages |

An app's guard allows `ManageOwnSubscription` to every signed-in user and
keeps the other four actions for staff. Its functions take no id: each
finds the subscription of the user `currentUserId` returns, and throws an
`AuthError` when that is null.

`authorize(action)` is exported for a vendor package and throws a
`ForbiddenError` unless the hook returns `true`.

## Tables

Schema `billing`. Every table also has `id`, `createdAt` and `updatedAt`.

| Table | Columns |
|---|---|
| `billing.products` | `name`, `description`, `active`, `trialDays` (null for no trial), `vendor`, `vendorId` |
| `billing.productFeatures` | `productId`, `position`, `text`. One row per line of a product's feature list. |
| `billing.prices` | `productId`, `amountCents`, `currency`, `interval` (null for a price paid once), `active`, `vendor`, `vendorId` |
| `billing.customers` | `email`, `name`, `userId`, `vendor`, `vendorId` |
| `billing.subscriptions` | `customerId`, `priceId`, `status`, `startedAt`, `trialEndsAt`, `currentPeriodEndsAt`, `canceledAt`, `endedAt`, `quantity`, `vendor`, `vendorId` |
| `billing.subscriptionChanges` | `subscriptionId`, `occurredAt`, `status`, `amountCents`, `interval`, `currency`, `quantity`. One row when a subscription is added and one each time its status, price or quantity changes. A row is never changed. |
| `billing.payments` | `customerId`, `subscriptionId`, `occurredAt`, `grossCents`, `feeCents`, `taxCents`, `netCents` (generated: `grossCents - feeCents`), `currency`, `description`, `vendor`, `vendorId` |
| `billing.refunds` | `paymentId`, `occurredAt`, `amountCents`, `feeRefundedCents`, `vendor`, `vendorId` |
| `billing.payouts` | `occurredAt`, `arrivalOn`, `amountCents`, `currency`, `status`, `vendor`, `vendorId` |
| `billing.events` | `vendor`, `vendorId`, `kind`. One row per vendor event received. |

- `vendor` is the vendor's name, such as `stripe` or `test`, and `vendorId`
  the record's id at that vendor. The pair is unique in each table. A
  product, price, customer or subscription the app made itself has both
  null, and a payment, refund or payout always has both.
- `customers.userId` is the id of the app's user, unique, with no foreign
  key.
- Every foreign key has `on delete restrict`, except that a product's
  features and a subscription's changes are deleted with their parent.

## Values

| TypeScript enum | Column | Values |
|---|---|---|
| `PriceInterval` | `prices.interval`, `subscriptionChanges.interval` | `month`, `year` |
| `SubscriptionStatus` | `subscriptions.status`, `subscriptionChanges.status` | `incomplete` (the first payment has not gone through), `trialing`, `active`, `pastDue` (the vendor is trying a failed payment again), `unpaid` (the vendor stopped trying), `paused`, `canceled` |
| `PayoutStatus` | `payouts.status` | `pending`, `inTransit`, `paid`, `canceled`, `failed` |
| `PaymentState` | none, computed from refunds | `succeeded`, `partiallyRefunded`, `refunded` |
| `ProductKind` | none, computed from prices | `oneTime`, `recurring` |
| `ActivityKind` | none, a row of `listCustomerActivity` | `payment`, `refund` |

## Tests

`elements test` runs `src/test.ts` and the twenty `src/*.test.ts` files.
