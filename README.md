# @elements/billing

Billing records for an Elements app: products, prices, customers,
subscriptions, payments, refunds and payouts. The package names no payment
vendor. A vendor package such as `@elements/billing-stripe` writes these
records by calling the functions this package exports. The package does not
import a ledger: the app posts journal entries from the hooks. Money is stored
as an integer number of cents.

## Integration

Each block below is copied from the `saas` scaffold, where the build
type checks it, unless the text above the block names another file.

### Install

```bash Terminal
elements install @elements/billing
```

Billing records payments and starts none. To take payments, also install a
vendor package such as `@elements/billing-stripe`.

### Config Keys

```jsoc config.jsoc
billing: {
  currency: "USD",
},
```

`currency` is the ISO 4217 code, in capitals, of a price or payment recorded
without a currency. The key works in development with no value: `currency`
is `"USD"` when the key is left out. The key needs no other value in
production. Billing has no key for a path or an address: the app's
`index.ts` routes each page, and the app's wrapper templates pass each page
its links.

### Setup

The call goes in the app's `setup/packages.ts`, which the web server, the job
worker and the tests all run.

```ts setup/packages.ts
import config from "#config";
import * as ledger from "@elements/accounting-ledger";
import * as billing from "@elements/billing";
import { PayoutStatus } from "@elements/billing/models";
import * as billingStripe from "@elements/billing-stripe";
import { paymentPosting, payoutPosting, refundPosting } from "#app/shared/books/postings";
import { forgetCheckouts } from "#app/shared/checkout";
import { deliverPlan } from "#app/shared/delivery";
import { authorizeBilling } from "#app/shared/guard";

/* The calendar day of a time, as "2026-12-14", for a journal entry's date. */
function dayOf(time: Date): string {
  return time.toISOString().slice(0, 10);
}

/* True for a payout that did not reach the bank. */
function didNotArrive(status: PayoutStatus): boolean {
  return status === PayoutStatus.Failed || status === PayoutStatus.Canceled;
}

billing.configure(config.billing, {
  authorize: authorizeBilling,
  onPlanChanged: (change) => {
    deliverPlan(change);
    forgetCheckouts(change.userId);
  },
  onProductSaved: billingStripe.pushProduct,
  onPriceSaved: billingStripe.pushPrice,
  productUrl: billingStripe.productUrl,
  priceUrl: billingStripe.priceUrl,

  onPaid: (payment) => {
    ledger.post(
      paymentPosting({
        id: payment.id,
        occurredOn: dayOf(payment.occurredAt),
        description: payment.description ?? "",
        grossCents: payment.grossCents,
        feeCents: payment.feeCents,
        taxCents: payment.taxCents,
      }),
    );
  },

  onRefunded: (refund, payment) => {
    ledger.post(
      refundPosting({
        id: refund.id,
        occurredOn: dayOf(refund.occurredAt),
        description: `Refund, ${payment.description ?? "payment"}`,
        amountCents: refund.amountCents,
        feeRefundedCents: refund.feeRefundedCents,
      }),
    );
  },

  onPayout: (payout) => {
    ledger.post(
      payoutPosting({
        id: payout.id,
        occurredOn: dayOf(payout.occurredAt),
        amountCents: payout.amountCents,
      }),
    );
  },

  // A payout that failed or was called off after it was recorded never
  // reached the bank, so its journal entry is reversed. Posting a payout
  // that is already posted writes nothing and returns the entry's id.
  onPayoutChanged: ({ payout, previousStatus }) => {
    if (didNotArrive(payout.status) && !didNotArrive(previousStatus)) {
      const posted = ledger.post(
        payoutPosting({
          id: payout.id,
          occurredOn: dayOf(payout.occurredAt),
          amountCents: payout.amountCents,
        }),
      );

      ledger.reverse(posted);
    }
  },
});
```

Every hook is optional, and an app passes only the hooks for the packages it
installs. With no `authorize` hook, billing refuses every page and every
function that changes a product or a price.

### Routes

Billing has seven pages and no router. The app routes each page it shows in
`index.ts`, at any path. The paths below are the `saas` scaffold's.

```ts index.ts
import billingOverview from "#app/pages/billing/overview";
import billingPayments from "#app/pages/billing/payments";
import billingSubscriptions from "#app/pages/billing/subscriptions";
import billingCustomers from "#app/pages/billing/customers";
import billingCustomer from "#app/pages/billing/customer";
import billingProducts from "#app/pages/billing/products";
import billingPayouts from "#app/pages/billing/payouts";

app.route("/b/billing", billingOverview);
app.route("/b/billing/payments", billingPayments);
app.route("/b/billing/subscriptions", billingSubscriptions);
app.route("/b/billing/customers", billingCustomers);
app.route("/b/billing/customers/:id", billingCustomer);
app.route("/b/billing/products", billingProducts);
app.route("/b/billing/payouts", billingPayouts);
```

Each route is a wrapper page of the app: a folder with two files. `index.ts`
calls the package's `load(req, res)`, and `template.ehtml` holds `<html>`,
the app's layout and the package's template. The customers page of the
`saas` scaffold is below. The other six pages differ in the page's name and
in the `links` the template takes: `overview` (`Overview`, `OverviewData`),
`payments` (`Payments`, `PaymentsData`), `subscriptions` (`Subscriptions`,
`SubscriptionsData`), `customer` (`Customer`, `CustomerData`), `products`
(`Products`, `ProductsData`) and `payouts` (`Payouts`, `PayoutsData`).
`shellFor`, `Shell`, `SiteLayout`, the favicon and `style.css` are the app's
own files.

```ts app/pages/billing/customers/index.ts
import { Request, Response } from "@elements/app";
import load from "@elements/billing/pages/customers";
import { shellFor } from "#app/shared/shell";
import html from "./template";

export default function route(req: Request, res: Response) {
  return new html({
    shell: shellFor(req),
    data: load(req, res),
  });
}
```

```ehtml app/pages/billing/customers/template.ehtml
import "./style.css";
import favicon from "#app/shared/assets/favicons/favicon.svg";
import type { CustomersData } from "@elements/billing/pages/customers";
import { Customers } from "@elements/billing/pages/customers/template";
import { Shell } from "#app/shared/site";
import { SiteLayout } from "#app/shared/templates/site-layout";

<html lang="en" class="page-billing-customers" (
  shell: Shell = { sidebarOpen: true, userName: "" },
  data: CustomersData,
)>
  <head>
    <title>{data.title}</title>
    <meta name="description" content="Every customer.">
    <link rel="icon" type="image/svg+xml" href={favicon} />
  </head>
  <body>
    <SiteLayout {shell} active="customers">
      <Customers {data} links={{ customer: (id: string) => `/b/billing/customers/${id}` }} />
    </SiteLayout>
  </body>
</html>
```

A billing page that links to another page of the app takes the addresses in
a required `links` attribute, so the app's wrapper template is the one file
that says where each link of the page goes. A wrapper template that leaves
out `links`, or one member of it, is a compile error. The type of each
page's `links` is exported from the page's `index.ts`, as its data type is.

| Page | `links` type | The wrapper template passes |
|---|---|---|
| `overview` | `OverviewLinks` | `links={{ payments: "/b/billing/payments" }}` |
| `customers` | `CustomersLinks` | ``links={{ customer: (id: string) => `/b/billing/customers/${id}` }}`` |
| `customer` | `CustomerLinks` | `links={{ customers: "/b/billing/customers" }}` |
| `payments` | `PaymentsLinks` | ``links={{ record: (id: string) => `/b/books/entries/${id}` }}`` |
| `payouts` | `PayoutsLinks` | ``links={{ record: (id: string) => `/b/books/entries/${id}` }}`` |
| `subscriptions`, `products` | none | The template takes `data` alone. |

`payments` in `OverviewLinks` is the address of the payments page.
`customer` in `CustomersLinks` returns the address of the customer page for
a customer's id. `customers` in `CustomerLinks` is the address of the
customers page. `record` in `PaymentsLinks` and `PayoutsLinks` returns the
address of a record of the app's own, such as a journal entry, for the
record's id: "Templates" below has the two fields of the data that name the
records. An app with no such records passes `record: () => ""`, and the page
never calls it.

The search, the status filter and the links to each page of a list are a
query on the address the browser is at, such as `?q=ada&page=2`, so they
need no path.

### Menu

The menu entries go in the list of the app's menu file,
`app/shared/templates/site-layout/index.ehtml`. The customer page has no
entry, because the customers page links to it.

```ts app/shared/templates/site-layout/index.ehtml
{
  label: "Revenue",
  pages: [
    { page: "billing", label: "Billing", href: "/b/billing", icon: "sparkles" },
    { page: "payments", label: "Payments", href: "/b/billing/payments", icon: "file-text" },
    { page: "subscriptions", label: "Subscriptions", href: "/b/billing/subscriptions", icon: "refresh-cw" },
    { page: "customers", label: "Customers", href: "/b/billing/customers", icon: "user" },
    { page: "products", label: "Products", href: "/b/billing/products", icon: "square" },
    { page: "payouts", label: "Payouts", href: "/b/billing/payouts", icon: "arrow-right" },
  ],
},
```

### Hooks

`authorize` connects billing to the package that signs people in. Billing
passes the hook a `BillingAction` and allows the action only when the hook
returns `true`. The `saas` scaffold keeps one row for each action in
`app/shared/guard.ts`, and `@elements/auth` checks the signed-in user's
roles. `FINANCE` is the app's list of role names, `["employee", "finance"]`.

```ts app/shared/guard.ts
import { BillingAction } from "@elements/billing/models";
import * as auth from "@elements/auth";
import { FINANCE } from "./access";

const BILLING: Record<BillingAction, string[]> = {
  [BillingAction.Read]: FINANCE,
  [BillingAction.Import]: FINANCE,
  [BillingAction.ManageCatalog]: FINANCE,
};

/** @server */
export function authorizeBilling(action: BillingAction): boolean {
  auth.requireRoles(BILLING[action]);

  return true;
}
```

`onPaid`, `onRefunded`, `onPayout` and `onPayoutChanged` connect billing to
`@elements/accounting-ledger`. Billing calls each hook inside the database
transaction that writes the payment, refund or payout, so the journal entry
commits with the row. In the `configure` call above each hook passes the
amounts to a function of the app that returns the journal entry, and
`ledger.post` writes the entry. The function for a payment, from
`app/shared/books/postings.ts` of the `saas` scaffold, is below. `CODES` is the
app's list of ledger account codes.

```ts app/shared/books/postings.ts
import type { Posting } from "@elements/accounting-ledger/models";
import { CODES } from "./chart";

/** A payment as billing reports it, in cents. */
export interface PaidAmounts {
  id: string;
  occurredOn: string;
  description: string;
  grossCents: number;
  feeCents: number;
  taxCents: number;
}

export function paymentPosting(payment: PaidAmounts): Posting {
  const netCents = payment.grossCents - payment.feeCents;

  return {
    postedOn: payment.occurredOn,
    memo: payment.description || "Stripe payment",
    source: "billing.payment",
    sourceId: payment.id,
    lines: [
      { code: CODES.stripeBalance, debitCents: netCents, creditCents: 0 },
      { code: CODES.processingFees, debitCents: payment.feeCents, creditCents: 0 },
      { code: CODES.subscriptions, debitCents: 0, creditCents: payment.grossCents - payment.taxCents },
      { code: CODES.salesTaxPayable, debitCents: 0, creditCents: payment.taxCents },
    ],
  };
}
```

`onPlanChanged` connects billing to the app's own product. Billing calls the
hook when a user's plan starts, changes or stops running, and the app gives
the user what the plan pays for or takes it away. `deliverPlan` of the `saas`
app, in `app/shared/delivery.ts`, keeps one row in the app's `workspaces`
table for each user with a running plan. `forgetCheckouts` is the app's
function that deletes the Stripe Checkout sessions it saved for the user.

```ts app/shared/delivery.ts
import { db } from "@elements/app";
import type { PlanChange } from "@elements/billing";

/** @server */
export function deliverPlan(change: PlanChange): void {
  if (!change.current) {
    db.query`
      delete from workspaces
      where userId = ${change.userId}
    `;

    return;
  }

  db.query`
    insert into workspaces (
      userId,
      planName,
      seats
    ) values (
      ${change.userId},
      ${change.current.productName},
      ${change.current.quantity}
    )
    on conflict (userId) do update
    set planName = excluded.planName,
        seats = excluded.seats
  `;
}
```

`onProductSaved`, `onPriceSaved`, `productUrl` and `priceUrl` connect billing
to a vendor package. `@elements/billing-stripe` exports a function for each,
as in the `configure` call above. A product or price saved on the products
page is then created or changed in Stripe by the same action, and the page
links each row to its page in the Stripe dashboard.

`onSubscriptionChanged` reports every subscription that is added or changed.
No scaffold passes it. The call below is the one billing's own test in
`src/test.ts` compiles: it keeps each subscription the hook is given.

```ts
import { configure } from "@elements/billing";
import type { Subscription } from "@elements/billing";

const changes: Subscription[] = [];

configure({}, {
  onSubscriptionChanged: (subscription) => {
    changes.push(subscription);
  },
});
```

## Tables

The tables are in the `billing` Postgres schema. The build applies the
migration in `src/migrations/` when the app installs the package.

| Table | Columns besides `id`, `createdAt` and `updatedAt` |
|---|---|
| `billing.products` | `name`, `description` (null when none was written), `active`, `vendor`, `vendorId`. |
| `billing.productFeatures` | One row per line of a product's feature list: `productId`, `position`, `text`. The rows of a product are deleted with the product. |
| `billing.prices` | `productId`, `amountCents`, `currency`, `interval` (`billing.priceInterval`, null for a price paid once), `active`, `vendor`, `vendorId`. |
| `billing.customers` | `email`, `name`, `userId` (`uuid`), `vendor`, `vendorId`. |
| `billing.subscriptions` | `customerId`, `priceId`, `status` (`billing.subscriptionStatus`), `startedAt`, `trialEndsAt`, `currentPeriodEndsAt`, `canceledAt`, `endedAt`, `quantity`, `vendor`, `vendorId`. |
| `billing.subscriptionChanges` | The history of each subscription. One row when a subscription is added and one each time its status, price, interval, currency or quantity changes: `subscriptionId`, `occurredAt`, `status` (`billing.subscriptionStatus`), `amountCents`, `interval` (`billing.priceInterval`), `currency`, `quantity`. Billing never changes a row after it is written. `amountCents`, `interval` and `currency` are the price as it was at `occurredAt`, and null for a subscription with no price. This is history and not a derived value: the subscription's own row holds only what is true now. The rows of a subscription are deleted with the subscription. |
| `billing.payments` | `customerId`, `subscriptionId`, `occurredAt`, `grossCents`, `feeCents`, `taxCents`, `netCents` (generated: `grossCents - feeCents`), `currency`, `description` (null when the vendor gave no text), `vendor`, `vendorId`. |
| `billing.refunds` | `paymentId`, `occurredAt`, `amountCents`, `feeRefundedCents`, `vendor`, `vendorId`. |
| `billing.payouts` | `occurredAt`, `arrivalOn`, `amountCents`, `currency`, `status` (`billing.payoutStatus`), `vendor`, `vendorId`. |
| `billing.events` | One row per vendor event that was handled: `vendor`, `vendorId`, `kind` (the vendor's name for the event). |

One migration creates the schema. Every statement in the migration can run
twice.

A subscription has five times and a quantity.

| Column | Type | Meaning |
|---|---|---|
| `startedAt` | `timestamptz not null default now()` | When the subscription began. With a trial, the start of the trial. |
| `trialEndsAt` | `timestamptz`, may be null | When the trial ends or ended. Null with no trial. |
| `currentPeriodEndsAt` | `timestamptz`, may be null | When the period that is paid for ends. |
| `canceledAt` | `timestamptz`, may be null | When the cancellation was requested. |
| `endedAt` | `timestamptz`, may be null | When it stopped being a subscription. Never before `startedAt`. |
| `quantity` | `integer not null default 1` | How many of the price the subscription is for. Two licenses is 2. |

A subscription canceled at the end of its period has `canceledAt` set and
`endedAt` later.

`vendor` is the vendor's name, such as `stripe`, and `vendorId` is the id of
the record at that vendor. A product, price, customer or subscription the app
made itself has both null, and a row has both or neither. No two rows of a
table have the same `vendor` and `vendorId`. Payments, refunds, payouts and
events always have both.

`currency` is the ISO 4217 code in capitals, such as `USD`. A check
constraint refuses `usd`.

`billing.customers.userId` is the id of the app's user, such as
`auth.users.id`. The app fills the column. The column has no foreign key,
because the users table belongs to another package. No two customers have the
same `userId`. A customer's `email` and `name` are null when no one gave one.

Every foreign key has `on delete restrict`: a product with prices, a customer
with subscriptions or payments, a price with subscriptions, a subscription
with payments and a payment with refunds cannot be deleted. A payment of a
subscription has the subscription's customer: a foreign key on
`(subscriptionId, customerId)` refuses any other customer.

Three values are not stored, because other columns or other rows decide them:

- `payments.netCents` is a generated column. An `insert` that names
  `netCents` fails.
- A payment's refunded amount and state are computed from the payment's rows
  in `billing.refunds` by every query that reads a payment. `Payment` has
  them as `refundedCents` and `state`.
- A product's kind is computed from its prices. `Product.kind` is
  `ProductKind.Recurring` when one of the product's prices has an interval,
  and `ProductKind.OneTime` otherwise.

## Enums

Each enum is exported from `@elements/billing` and from
`@elements/billing/models`. The value of each member is the label Postgres
stores, in camelCase.

| TypeScript enum | Postgres type | Labels |
|---|---|---|
| `PriceInterval` | `billing.priceInterval` | `month`, `year` |
| `SubscriptionStatus` | `billing.subscriptionStatus` | `incomplete`, `trialing`, `active`, `pastDue`, `unpaid`, `paused`, `canceled` |
| `PayoutStatus` | `billing.payoutStatus` | `pending`, `inTransit`, `paid`, `canceled`, `failed` |
| `PaymentState` | none, computed from refunds | `succeeded`, `partiallyRefunded`, `refunded` |
| `ProductKind` | none, computed from prices | `oneTime`, `recurring` |
| `ActivityKind` | none, a row of `listCustomerActivity` | `payment`, `refund` |

The subscription statuses are billing's own. `incomplete` is a subscription
whose first payment has not gone through. `trialing` pays nothing yet.
`active` is paid. `pastDue` has a failed payment that the vendor is trying
again. `unpaid` is open after the vendor stopped trying. `paused` is on hold.
`canceled` is over. A vendor package maps each of its vendor's words to one
of these and throws on a word it does not know.

## Recurring Revenue

Recurring revenue has one definition, in `src/models.ts`.
`monthlyRecurringRevenue()` calls it, and an app calls it for the recurring
revenue it passes to another package's hook.

| Function | Result |
|---|---|
| `isPaying(status)` | True for `active` and `pastDue`. |
| `isRunning(status)` | True for `trialing`, `active` and `pastDue`. |
| `monthlyCents(amountCents, interval, quantity?)` | The price times the quantity for a monthly price. For a yearly price, the price times the quantity, divided by 12 and rounded to the nearest cent. 0 for a price with no interval. |
| `recurringCents(subscription, at?)` | `monthlyCents` of the subscription's price and quantity when `isPaying(status)` is true and `endedAt` is null or after `at`. Otherwise 0, and 0 when `amountCents` is null. A row of `listSubscriptions()` is a valid argument. So is a row of `listSubscriptionChanges()`, for the recurring revenue of the subscription from that row until its next row. |

## Configuration

"Integration" above has the `configure` call as an app writes it, the routes
and the config keys. The types of the call are below.

```ts
function configure(opts?: BillingOptions, hooks?: BillingHooks): void;

interface BillingOptions {
  currency?: string; // the currency of a price or payment recorded without one, "USD" by default
}

interface BillingHooks {
  onPaid?: (payment: Payment) => void | Promise<void>;
  onRefunded?: (refund: Refund, payment: Payment) => void | Promise<void>;
  onPayout?: (payout: Payout) => void | Promise<void>;
  onPayoutChanged?: (change: PayoutChange) => void | Promise<void>; // { payout, previousStatus }
  onSubscriptionChanged?: (subscription: Subscription) => void | Promise<void>;
  onPlanChanged?: (change: PlanChange) => unknown;
  onProductSaved?: (product: Product) => unknown;
  onPriceSaved?: (price: Price) => unknown;
  productUrl?: (product: Product) => string | null | Promise<string | null>;
  priceUrl?: (price: Price) => string | null | Promise<string | null>;
  authorize?: (action: BillingAction) => boolean | Promise<boolean>;
}

interface PlanChange {
  userId: string;
  previous: Plan | null; // the plan the user had, null when they had none
  current: Plan | null;  // the plan the user has now, null when they have none
}
```

## Hooks

- `onPaid` is called the first time a payment is recorded. The payment has
  `grossCents`, `feeCents` and `netCents` set.
- `onRefunded` is called the first time a refund is recorded, with the refund
  and the payment the refund belongs to.
- `onPayout` is called the first time a payout is recorded.
- `onSubscriptionChanged` is called when a subscription is added, and when the
  status, the price, the quantity, `startedAt`, `trialEndsAt`,
  `currentPeriodEndsAt`, `canceledAt` or `endedAt` of a subscription changes.
- `onPlanChanged` is called when the result of `currentPlan(userId)` changes
  for a user: a subscription started, its price, quantity, status or dates
  changed, the user asked to cancel, the subscription became `unpaid`,
  `paused` or `canceled`, or it ended. It is also called when `upsertCustomer`
  gives a `userId` to a customer who has a running subscription. It is not
  called for a customer whose `userId` is null. "Delivery" below
  has an example.
- `onProductSaved` is called when the products page adds or changes a
  product, and `onPriceSaved` when the page adds, archives or restores a
  price. `productUrl` and `priceUrl` return the address of a row's page at the
  payment vendor, or null. A vendor package exports the four functions.
  "Catalog" below says what each one does.
- Billing calls each `on` hook inside the `db.tx()` that writes the row. The
  rows a hook writes commit with billing's row. When a hook throws, billing's
  row and the hook's rows are rolled back, and the error reaches the caller.
- `authorize` is given a `BillingAction` and must return `true` to allow the
  current session to take the action. Billing throws a `ForbiddenError` when
  the hook returns `false`, another value or nothing, and when the app passes
  no `authorize`. A hook can also throw to refuse, and billing throws the
  hook's error on unchanged, so a hook that throws an `AuthError` sends a
  signed-out person to sign in. The hook can be `async`. The `load` function
  of every page calls `authorize` first.
- Billing waits for every hook before it continues, so each hook can be
  `async`.

Billing has no checkout function. A vendor package starts a checkout, as
`checkout` in `@elements/billing-stripe` does.

## Permissions

`BillingAction` is an enum exported from `@elements/billing` and from
`@elements/billing/models`. Each function below calls the `authorize` hook
with its action as its first statement.

| Action | Allows | Functions that pass it |
|---|---|---|
| `BillingAction.Read` | Open billing's pages and read the rows they list. | The `load` function of each page: `overview`, `payments`, `subscriptions`, `customers`, `customer`, `products`, `payouts` |
| `BillingAction.Import` | Start an import of a vendor's history. | `importNow` in `@elements/billing-stripe` |
| `BillingAction.ManageCatalog` | Add and change products, their features and their prices. | `saveProduct`, `addPrice`, `setPriceActive` |

`authorize(action)` is exported for a vendor package. It calls the app's
`authorize` hook with the action, and throws a `ForbiddenError` when the app
passed no hook or the hook did not return `true`.

The types `Product`, `Price`, `Customer`, `Subscription`, `Payment`, `Refund`,
`Payout`, `CustomerActivity`, `CustomerLifetime` and the input types are
exported from `@elements/billing` and from `@elements/billing/models`. The
data type of a page is exported from that page, as in
`@elements/billing/pages/customers`.

## Exports

Every function has the `@server` build tag. `recordPayment`, `recordRefund`,
`recordPayout`, `upsertSubscription`, `changePayoutStatus` and `currentPlan` return
a promise, so write `await` in front of each call.

| Function | Result |
|---|---|
| `upsertProduct(input)` | Adds a product, or changes the product with the same `id` or the same `vendor` and `vendorId`. The input has no `kind`. `description` and `features` are optional: one left out keeps what the row has, a `description` of null clears it, and `features` replaces the list. Returns the product. |
| `upsertPrice(input)` | Adds or changes a price, found the same way. Returns the price. |
| `upsertCustomer(input)` | Adds or changes a customer, found by `id`, then by `vendor` and `vendorId`, then by `userId`. A field left out keeps its value. Calls `onPlanChanged` when the `userId` it sets gives a user a plan. Returns the customer. |
| `upsertSubscription(input)` | Adds or changes a subscription, calls `onSubscriptionChanged` when the subscription is new or changed, and calls `onPlanChanged` when the plan of the customer's user changed. `customerId` and `status` are required. `status` is a `SubscriptionStatus`. `priceId`, `startedAt`, `trialEndsAt`, `currentPeriodEndsAt`, `canceledAt`, `endedAt` and `quantity` are optional: one left out keeps the value the row has, and on a new row is null, with `startedAt` now and `quantity` 1. A date other than `startedAt` passed as null is cleared. Returns the subscription. |
| `recordPayment(input)` | Records a payment once per `vendor` and `vendorId` and calls `onPaid`. The input has no `netCents`. With a `subscriptionId` and no `customerId`, the payment takes the subscription's customer. Returns `{ record, isNew }`. |
| `recordRefund(input)` | Records a refund once and calls `onRefunded` with the refund and the payment, which has the new `refundedCents` and `state`. `amountCents` is more than zero. Returns `{ record, isNew }`. |
| `recordPayout(input)` | Records a payout once and calls `onPayout`. `status` is a `PayoutStatus`, `PayoutStatus.Paid` when left out. Returns `{ record, isNew }`. |
| `recordEvent(vendor, vendorId, kind)` | Marks a vendor event as handled. Returns true the first time and false after that. |
| `currentPlan(userId)` | The plan of the user with that id: their running subscription with its product and price, as a `Plan`, or null. A subscription is running when its status is `trialing`, `active` or `pastDue` and `endedAt` is null or in the future. When a user has two, the one that started last is the plan. |
| `customerFor(userId)` | The customer whose `userId` is that user's id, or null. |
| `listSubscriptionChanges(filter?)` | The rows of `billing.subscriptionChanges`, the oldest first, as `SubscriptionChange` rows: `subscriptionId`, `occurredAt`, `status`, `amountCents`, `interval`, `currency`, `quantity`. The filter's `subscriptionId` keeps one subscription, and `from` and `until` keep the rows at or after `from` and before `until`. A subscription's status, price and quantity at a moment are its last row at or before that moment. `upsertSubscription` writes the rows, in its own transaction: one for a new subscription at its `startedAt`, and one when the status, price or quantity differs from the last row, at the input's `changedAt` or now. |
| `changePayoutStatus(id, status)` | Changes the status of a recorded payout and returns the payout. When the status differs from the stored one, it calls `onPayoutChanged` with `{ payout, previousStatus }` in the same transaction, so an app reverses what it posted for a payout that failed, and a hook that throws leaves the status as it was. Throws a `NotFoundError` when no payout has the id. |
| `billingOptions()` | The options `configure` was given, with their defaults: `currency`. |
| `listPlans()` | The plans a pricing page offers, as `PlanForSale` rows: every active price that has an interval and whose product is active, with the product's name, description and features, the lowest amount first. |
| `monthlyRecurringRevenue()` | `{ monthlyCents, subscriptions, trials, currency }`. `monthlyCents` is the sum of `recurringCents` over the subscriptions, and `subscriptions` counts the subscriptions that are paying: status `active` or `pastDue`, and `endedAt` null or in the future. A `trialing` subscription pays nothing yet, so it is in neither figure and is counted in `trials`. A `canceled` or ended subscription is in none of the three. Only subscriptions whose price is in the `currency` option are counted. |
| `paymentsByMonth(months?, until?)` | One row per month, oldest first: `month`, `payments`, `grossCents`, `feeCents`, `netCents`, `refundedCents`. |
| `customerSince(id)` | The day a customer began: the earliest of the start of their subscriptions, their payments and the day their row was added. Throws a `NotFoundError` when no customer has the id. |
| `listCustomerActivity(customerId)` | Every payment and refund of one customer, the newest first, each with `kind` (an `ActivityKind`), `state` (a `PaymentState`, null for a refund), `grossCents`, `feeCents` and `netCents`. The amounts of a refund are negative. |
| `listProducts()`, `listPrices(productId?)`, `listCustomers()`, `listSubscriptions(customerId?)`, `listPayments(limit?)`, `listRefunds(paymentId?)`, `listPayouts()` | The rows of each table. Prices come with the product name, customers with their payment totals, subscriptions with customer, product and price, payments with the customer. |
| `pagePayments(filter?)`, `pageSubscriptions(filter?)`, `pageCustomers(filter?)`, `pagePayouts(filter?)` | One page of a table's rows, `PAGE_SIZE` (25) rows at most, in the same order as the `list` function of that table. The filter's `text` keeps the rows that contain the text: a payment's customer, description or vendor id, a subscription's customer or product, a customer's email or name. `state` keeps payments of one `PaymentState`, and `status` keeps subscriptions or payouts of one status. `page` is the page, counted from 1. The result has the rows, `total` (the count of every row that matches the filter), `page`, `pages` and `pageSize`. A page after the last page returns the last page. |
| `findProduct(id)`, `findPrice(id)`, `findCustomer(id)`, `findSubscription(id)`, `findPayment(id)` | The row with that id. Throws a `NotFoundError` when no row has the id. |
| `findProductByVendorId(vendor, vendorId)` and the same for price, customer, subscription, payment, refund and payout | The row a vendor knows by `vendorId`, or undefined. |
| `findCustomerByUserId(userId)` | The customer whose `userId` is that user's id, or undefined. |

A record function that is given a `vendor` and `vendorId` it has recorded
before changes no row, calls no hook and returns the first row with
`isNew: false`.

A vendor package calls `recordPayment` once per payment, after it has read the
vendor's fee. `onPaid` is therefore called with the gross amount, the fee and
the net amount, and a journal entry posted from `onPaid` has all three.

## Catalog

The `products` page is where a person adds what the business sells.

1. Press "Add product" in the page's header. In the dialog, fill in a name,
   one sentence of description, and the features, one to a line. Press
   "Add product".
2. The product appears in the list. In the product's card, press "Add price".
   In the dialog, type a price in dollars, choose "Each month", "Each year" or
   "Once", and press "Add price". Billing stores the amount in cents. A
   product can have several prices, such as a monthly price and a yearly
   price.
3. `listPlans()` now returns the product's recurring prices, so the app's
   pricing page shows them.

"Change" on a product's card fills the form with the product, to change its
name, description, features and whether it is active. The amount of a price is
never changed, because a payment vendor keeps a price as it was sold. To change
what a product costs, press "Archive" on the price and add another price.
`listPlans()` leaves out an archived price, and a checkout of an archived price
is refused. A subscription that already has the price keeps the price.

The page calls three `@rpc` functions, each exported from `@elements/billing`.
Each one calls `authorize(BillingAction.ManageCatalog)` first. A session that
`authorize` refuses for `ManageCatalog` sees the list with no form and no
buttons.

| Function | Result |
|---|---|
| `saveProduct(input)` | Adds a product, or with an `id` changes it. `input` is `{ id?, name, description, features, active }`. Returns the product as a `CatalogProduct`: the product with `url` and `prices`. |
| `addPrice(input)` | Adds a price to a product. `input` is `{ productId, amount, interval }`. `amount` is dollars as typed, such as `"50"` or `"49.50"`. `interval` is a `PriceInterval`, or null for a price paid once. Returns the product. |
| `setPriceActive(priceId, active)` | Archives a price, or restores it when `active` is true. Returns the price's product. |
| `listCatalog()` | Every product as a `CatalogProduct`, ordered by name, each with its prices ordered by amount. It has the `@server` build tag and is what the page's `load` calls. |
| `dollarsToCents(amount)` | An amount typed in dollars as an integer of cents. `"$1,200.00"` is 120000. Text that is not dollars and cents throws a `ValidationError`. |

A payment vendor package writes each saved row to the vendor through four
hooks: `onProductSaved`, `onPriceSaved`, `productUrl` and `priceUrl`. The
`configure` call in "Integration" passes the four functions of
`@elements/billing-stripe`.

`saveProduct` then creates the product in Stripe, or updates the Stripe
product, inside the `db.tx()` that writes the billing row. `addPrice` creates
the price in Stripe, and `setPriceActive` archives or restores the Stripe
price. When Stripe refuses a request, the billing row is not written and the
page shows Stripe's message under the form. Each product and each price that
Stripe has shows an "Open in Stripe" link to the row's page in the Stripe
dashboard.

Without the hooks, or with no Stripe key set, the rows are saved in billing
only. `checkout` in `@elements/billing-stripe` creates a price and its product
in Stripe the first time the price is sold.

Billing names no vendor. The words of the link are "Open in" and the row's
`vendor` with a capital letter.

## Delivery

Billing records what a user pays for. The app decides what the user gets for
it, in two places.

`currentPlan(userId)` answers which plan a user has now. Call it wherever the
app decides what a user may open or do.

```ts
interface Plan {
  subscriptionId: string;
  customerId: string;
  productId: string;
  productName: string;
  priceId: string;
  amountCents: number;             // the price of one
  currency: string;
  interval: PriceInterval | null;
  quantity: number;                // how many the subscription is for
  status: SubscriptionStatus;      // trialing, active or pastDue
  startedAt: Date;
  trialEndsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  canceledAt: Date | null;         // set when the user asked to cancel
}
```

```ts app/shared/access.ts
import { ForbiddenError, session } from "@elements/app";
import { currentPlan } from "@elements/billing";

/** Throws unless the signed-in user has a plan. */
export async function requirePlan(): Promise<void> {
  const plan = await currentPlan(session.userId());

  if (!plan) {
    throw new ForbiddenError("This page needs a plan.");
  }
}
```

The `onPlanChanged` hook is where the app's own delivery code goes: the code
that creates the license, the workspace, the seats or the download when a plan
starts, and that takes them away when the plan ends. Billing calls the hook
inside the `db.tx()` that writes the subscription, so the rows the hook writes
commit with the subscription. When the hook throws, the subscription is not
written, and a vendor's webhook delivers the event again.

```ts setup/packages.ts
billing.configure(config.billing, {
  onPlanChanged: (change) => {
    if (change.current && !change.previous) {
      // The plan started. Create what the user bought.
      createWorkspace(change.userId, change.current.productId, change.current.quantity);
    }
    else if (change.current) {
      // The price, quantity, status or dates changed, or the user asked to cancel.
      resizeWorkspace(change.userId, change.current.productId, change.current.quantity);
    }
    else {
      // The plan stopped running. Take away what the user had.
      closeWorkspace(change.userId);
    }
  },
});
```

`createWorkspace`, `resizeWorkspace` and `closeWorkspace` are the app's own
functions. Each one must give the same result when it is called twice with the
same arguments, because a user can lose a plan and start it again.

A plan a user asked to cancel keeps running until `currentPeriodEndsAt`. The
hook is called once when the user asks, with `current.canceledAt` set, and
again with `current` null when the vendor reports that the subscription ended.

## Pages

The package has no router and no `<html>` page. Each page is one folder under
`src/pages` with two files. `index.ts` exports the page's data type and a
default `load(req, res)` function, which calls `authorize`, reads the rows
and returns the data. `template.ehtml` exports one template that takes the
data in its `data` attribute, and the addresses of the pages it links to in
its `links` attribute, and holds the content of the page. The app routes
each page and renders the template in its own layout. The route in the table
is the `saas` scaffold's, and an app can route a page at any path.

| Page folder | Tag | Data type | Links type | Route in the app | What `load` checks |
|---|---|---|---|---|---|
| `overview` | `<Overview>` | `OverviewData` | `OverviewLinks` | `/b/billing` | `authorize(BillingAction.Read)` |
| `payments` | `<Payments>` | `PaymentsData` | `PaymentsLinks` | `/b/billing/payments` | `authorize(BillingAction.Read)` |
| `subscriptions` | `<Subscriptions>` | `SubscriptionsData` | none | `/b/billing/subscriptions` | `authorize(BillingAction.Read)` |
| `customers` | `<Customers>` | `CustomersData` | `CustomersLinks` | `/b/billing/customers` | `authorize(BillingAction.Read)` |
| `customer` | `<Customer>` | `CustomerData` | `CustomerLinks` | `/b/billing/customers/:id` | `authorize(BillingAction.Read)`, then throws a `NotFoundError` when no customer has the id in `req.params.id` |
| `products` | `<Products>` | `ProductsData` | none | `/b/billing/products` | `authorize(BillingAction.Read)`. `canManage` in the data is whether `authorize(BillingAction.ManageCatalog)` allowed the session. |
| `payouts` | `<Payouts>` | `PayoutsData` | `PayoutsLinks` | `/b/billing/payouts` | `authorize(BillingAction.Read)` |

Every data type has `title`, for the app's `<title>`. The customers page
links each customer's name to the address `links.customer` returns for the
customer's id, so an app that routes the customers page also routes the
customer page with an `:id` segment.

The payments, subscriptions, customers and payouts pages each show one page
of 25 rows. `load` reads the page's query: `q` is the search text, `status`
is one status (a `PaymentState` on the payments page), and `page` is the
page. The table is in a `TableFrame` of `@elements/ui`. The frame's header
has a `ToolbarForm` that sets `q` and `status` and shows the count of the
rows that match, and the frame's footer has a link to each page. The filter
and the page are in the address, so a reload and the browser's back button
show the same rows. The payouts page has no search.

Every page draws its heading with the `PageHeader` template of
`@elements/ui` and writes `data.title` as the heading, so an app that names
the page differently in its menu passes its own `title` in the data, as in
`{ ...load(req, res), title: "Revenue" }`.

The customer page shows one customer: the name, the email, the day the
customer began, their subscriptions (plan, quantity, status, started, trial
end, ended), every payment and refund the newest first with gross, fee and
net, and three totals: paid, refunded, and paid less refunded.

"Routes" in "Integration" has the two files of an app
page.

## Templates

The page templates are built from smaller templates, each exported as
`@elements/billing/templates/<name>`:
`payment-list` (`PaymentList`), `subscription-list` (`SubscriptionList`),
`customer-list` (`CustomerList`), `product-card` (`ProductCard`),
`payout-list` (`PayoutList`), `revenue-summary` (`RevenueSummary`),
`revenue-chart` (`RevenueChart`), `customer-subscriptions`
(`CustomerSubscriptions`), `customer-activity` (`CustomerActivityList`) and
`customer-lifetime` (`CustomerLifetimeSummary`).

An app can link each row of the payments page and the payouts page to a
record of its own, such as the journal entry the app posted for the row.
The app's route sets two fields on the data `load` returned before it
passes the data to the template: `recordsLabel`, the heading of the column,
and `records`, a `RowRecord` (`{ id, text }`) for each row by the row's id.
`id` is the id of the app's record and `text` is what the link reads. The
address of the link is what `record` of the page's `links` returns for that
`id`. `PaymentList` and `PayoutList` take `recordsLabel` and `records` as
attributes, and the function as `recordLink`. With no `recordsLabel` the
table has no such column.

`CustomerList` takes a required `customerLink` attribute, a function that
returns the address of a customer's page for the customer's id.

`SubscriptionList` writes a quantity other than 1 before the price, as in
`2 × $50.00 per month`, and writes the day a trial ends after the status of
a subscription that is trialing.

`RevenueSummary` writes the recurring revenue of the paying subscriptions
with their count, as in `554 paying subscriptions`, and under it the trials
as their own count, as in `173 trials running`. Trials are not part of the
revenue figure.

## Tests

`src/test.ts` checks the record, upsert and summary functions and the pages.
It writes and reads back every label of each enum, and checks that Postgres
refuses a value outside an enum, a currency in lower case, a `vendor` with no
`vendorId`, a second customer for one user, a payment of a subscription that
names another customer, an `insert` that names `netCents`, a refund of zero
and a delete of a row that other rows reference.
`src/rollback.test.ts` commits for real and proves that a hook that writes a
row and then throws leaves neither the payment nor the hook's row.
