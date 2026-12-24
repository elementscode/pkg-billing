import { NotFoundError, Sql, ValidationError, db, sql } from "@elements/app";
import { authorize, billingHooks, billingOptions, reportPlanChanged } from "./configure";
import { isEmailAddress } from "./email-address";
import {
  BillingAction,
  Customer,
  CustomerActivity,
  CustomerFilter,
  CustomerInput,
  CustomerPage,
  CustomerWithTotals,
  MonthOfPayments,
  Payment,
  PageCount,
  PaymentFilter,
  PaymentInput,
  PaymentPage,
  PaymentState,
  PaymentWithCustomer,
  Payout,
  PayoutFilter,
  PayoutInput,
  PayoutPage,
  PayoutStatus,
  Plan,
  PlanForSale,
  Price,
  PriceInput,
  PriceWithProduct,
  Product,
  ProductInput,
  ProductKind,
  Recorded,
  RecurringRevenue,
  RecurringTerms,
  Refund,
  RefundInput,
  Subscription,
  SubscriptionChange,
  SubscriptionChangeFilter,
  SubscriptionFilter,
  SubscriptionInput,
  SubscriptionPage,
  SubscriptionStatus,
  SubscriptionWithDetails,
  ActivityKind,
  isPaying,
  recurringCents,
} from "./models";

/* The columns of each table that its model holds, in one place so every
   query of a table returns the same row. */
/* The feature lines of the product read as pr, in order, as an array. */
const FEATURES: Sql = sql`
  coalesce(
    (
      select array_agg(f.text order by f.position)
      from billing.productFeatures f
      where f.productId = pr.id
    ),
    '{}'::text[]
  ) as features
`;

/* A product's kind is not stored. It is recurring when one of its prices
   has an interval. The table is read as pr. */
const PRODUCT: Sql = sql`
  pr.id,
  pr.name,
  pr.description,
  ${FEATURES},
  case
    when exists (
      select 1
      from billing.prices
      where productId = pr.id
        and interval is not null
    ) then ${ProductKind.Recurring}::text
    else ${ProductKind.OneTime}::text
  end as kind,
  pr.active,
  pr.trialDays,
  pr.vendor,
  pr.vendorId
`;

const PRICE: Sql = sql`
  id,
  productId,
  amountCents,
  currency,
  interval,
  active,
  vendor,
  vendorId
`;

const CUSTOMER: Sql = sql`
  id,
  email,
  name,
  userId,
  vendor,
  vendorId
`;

export const SUBSCRIPTION: Sql = sql`
  id,
  customerId,
  priceId,
  status,
  startedAt,
  trialEndsAt,
  currentPeriodEndsAt,
  canceledAt,
  endedAt,
  quantity,
  vendor,
  vendorId
`;

/* What was refunded of the payment read as p: the sum of its refunds. A
   payment's refunded state is told from this sum each time it is read, so
   it cannot disagree with the refunds. */
const REFUNDED: Sql = sql`
  left join lateral (
    select coalesce(sum(amountCents), 0)::bigint as cents
    from billing.refunds
    where paymentId = p.id
  ) r on true
`;

/* The statuses of a running subscription, for a status in (...) test. */
const RUNNING: Sql = sql`${SubscriptionStatus.Trialing}, ${SubscriptionStatus.Active}, ${SubscriptionStatus.PastDue}`;

/* The state of the payment read as p and joined with REFUNDED as r. */
const PAYMENT_STATE: Sql = sql`
  case
    when r.cents = 0 then ${PaymentState.Succeeded}::text
    when r.cents >= p.grossCents then ${PaymentState.Refunded}::text
    else ${PaymentState.PartiallyRefunded}::text
  end
`;

/* The columns of a payment, read as p and joined with REFUNDED as r. */
const PAYMENT: Sql = sql`
  p.id,
  p.customerId,
  p.subscriptionId,
  p.occurredAt,
  p.grossCents,
  p.feeCents,
  p.taxCents,
  p.netCents,
  p.currency,
  p.description,
  p.vendor,
  p.vendorId,
  r.cents as refundedCents,
  ${PAYMENT_STATE} as state
`;

const REFUND: Sql = sql`
  id,
  paymentId,
  occurredAt,
  amountCents,
  feeRefundedCents,
  vendor,
  vendorId
`;

/* arrivalOn is a calendar day, so it is read as text: "2026-12-14". */
const PAYOUT: Sql = sql`
  id,
  occurredAt,
  arrivalOn::text as arrivalOn,
  amountCents,
  currency,
  status,
  vendor,
  vendorId
`;

function checkCents(cents: number, what: string): void {
  if (!Number.isInteger(cents)) {
    throw new ValidationError(`${what} must be a whole number of cents.`);
  }
}

/* The vendor and vendorId of an input as they are stored: null when the
   input has none. */
function orNull(value: string | null | undefined): string | null {
  return value ? value : null;
}

/* A vendor record is named by both its vendor and its id there. */
function checkVendor(vendor: string, vendorId: string): void {
  if (!vendor || !vendorId) {
    throw new ValidationError("A record needs a vendor and a vendorId.");
  }
}

/** How many rows a page of a list holds. */
export const PAGE_SIZE = 25;

/* Text for a like pattern, with the characters a pattern reads as
   wildcards written as themselves. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/* The like pattern that keeps the rows containing a filter's text. With no
   text it keeps every row. */
function containing(text: string | undefined): string {
  return `%${escapeLike((text ?? "").trim())}%`;
}

/* The page that is read of `total` rows: the page that was asked for, or
   the first or last page when it is outside them. */
function pageCount(total: number, asked: number | undefined): PageCount {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(asked ?? 1) || 1), pages);

  return { total, page, pages, pageSize: PAGE_SIZE };
}

/* The count a counting query returned. */
function countOf(row: { count: number } | undefined): number {
  return row?.count ?? 0;
}

/* Products */

/** @server */
export function listProducts(): Product[] {
  return db.query<Product>`
    select ${PRODUCT}
    from billing.products pr
    order by pr.name, pr.id
  `.all();
}

/** @server */
export function findProduct(id: string): Product {
  return db.query<Product>`
    select ${PRODUCT}
    from billing.products pr
    where pr.id = ${id}
  `.firstOrThrow(new NotFoundError("No product has that id."));
}

/**
 * The product a vendor knows by vendorId, or undefined.
 *
 * @server
 */
export function findProductByVendorId(vendor: string, vendorId: string): Product | undefined {
  return db.query<Product>`
    select ${PRODUCT}
    from billing.products pr
    where pr.vendor = ${vendor}
      and pr.vendorId = ${vendorId}
  `.first();
}

/* Replaces the feature lines of a product. A line of only spaces is left
   out, and the lines are numbered in the order given. */
function replaceFeatures(productId: string, features: string[]): void {
  db.query`
    delete from billing.productFeatures
    where productId = ${productId}
  `;

  const lines = features.map((line) => line.trim()).filter((line) => line !== "");

  lines.forEach((line, position) => {
    db.query`
      insert into billing.productFeatures (
        productId,
        position,
        text
      ) values (
        ${productId},
        ${position},
        ${line}
      )
    `;
  });
}

/*
 * Makes the transaction wait while another transaction is adding or
 * changing the row with the same key, and holds the lock until this
 * transaction ends. An upsert looks for its row and then adds or changes
 * it. Without the lock, two transactions that are given one vendor id at
 * the same moment, such as a webhook and the page a buyer returns to, both
 * find no row and both add one, and the second is refused by the unique
 * index. With the lock the second waits, finds the first one's row and
 * changes it. The key is the table and what names the row.
 */
export function lockRow(table: string, kind: string, key: string): void {
  db.query`
    select pg_advisory_xact_lock(hashtextextended(${`billing.${table}:${kind}:${key}`}, 0))
  `;
}

/**
 * Adds a product or changes the one it names, and returns the row.
 *
 * @server
 */
export function upsertProduct(input: ProductInput): Product {
  const vendor = orNull(input.vendor);
  const vendorId = orNull(input.vendorId);

  return db.tx(() => {
    let existing: Product | undefined;

    if (input.id) {
      existing = findProduct(input.id);
    }
    else if (vendor && vendorId) {
      lockRow("products", vendor, vendorId);
      existing = findProductByVendorId(vendor, vendorId);
    }

    if (existing) {
      db.query`
        update billing.products
        set
          name = ${input.name},
          description = ${input.description === undefined ? existing.description : orNull(input.description)},
          active = ${input.active ?? existing.active},
          trialDays = ${input.trialDays === undefined ? existing.trialDays : input.trialDays},
          vendor = ${vendor ?? existing.vendor},
          vendorId = ${vendorId ?? existing.vendorId}
        where id = ${existing.id}
      `;

      if (input.features !== undefined) {
        replaceFeatures(existing.id, input.features);
      }

      return findProduct(existing.id);
    }

    const added = db.query<{ id: string }>`
      insert into billing.products (
        name,
        description,
        active,
        trialDays,
        vendor,
        vendorId
      ) values (
        ${input.name},
        ${orNull(input.description)},
        ${input.active ?? true},
        ${input.trialDays ?? null},
        ${vendor},
        ${vendorId}
      )
      returning id
    `.firstOrThrow();

    if (input.features !== undefined) {
      replaceFeatures(added.id, input.features);
    }

    return findProduct(added.id);
  });
}

/* Prices */

/**
 * Every price with the name of its product. With a productId, the prices
 * of that product.
 *
 * @server
 */
export function listPrices(productId?: string): PriceWithProduct[] {
  const ofProduct = productId ? sql`where p.productId = ${productId}` : sql``;

  return db.query<PriceWithProduct>`
    select
      p.id,
      p.productId,
      p.amountCents,
      p.currency,
      p.interval,
      p.active,
      p.vendor,
      p.vendorId,
      pr.name as productName
    from billing.prices p
    join billing.products pr on pr.id = p.productId
    ${ofProduct}
    order by pr.name, p.amountCents, p.id
  `.all();
}

/** @server */
export function findPrice(id: string): Price {
  return db.query<Price>`
    select ${PRICE}
    from billing.prices
    where id = ${id}
  `.firstOrThrow(new NotFoundError("No price has that id."));
}

/**
 * The price a vendor knows by vendorId, or undefined.
 *
 * @server
 */
export function findPriceByVendorId(vendor: string, vendorId: string): Price | undefined {
  return db.query<Price>`
    select ${PRICE}
    from billing.prices
    where vendor = ${vendor}
      and vendorId = ${vendorId}
  `.first();
}

/**
 * Adds a price or changes the one it names, and returns the row.
 *
 * @server
 */
export function upsertPrice(input: PriceInput): Price {
  const vendor = orNull(input.vendor);
  const vendorId = orNull(input.vendorId);

  checkCents(input.amountCents, "A price");

  return db.tx(() => {
    let existing: Price | undefined;

    if (input.id) {
      existing = findPrice(input.id);
    }
    else if (vendor && vendorId) {
      lockRow("prices", vendor, vendorId);
      existing = findPriceByVendorId(vendor, vendorId);
    }

    if (existing) {
      return db.query<Price>`
        update billing.prices
        set
          productId = ${input.productId},
          amountCents = ${input.amountCents},
          currency = ${input.currency ?? existing.currency},
          interval = ${input.interval === undefined ? existing.interval : input.interval},
          active = ${input.active ?? existing.active},
          vendor = ${vendor ?? existing.vendor},
          vendorId = ${vendorId ?? existing.vendorId}
        where id = ${existing.id}
        returning ${PRICE}
      `.firstOrThrow();
    }

    return db.query<Price>`
      insert into billing.prices (
        productId,
        amountCents,
        currency,
        interval,
        active,
        vendor,
        vendorId
      ) values (
        ${input.productId},
        ${input.amountCents},
        ${input.currency ?? billingOptions().currency},
        ${input.interval ?? null},
        ${input.active ?? true},
        ${vendor},
        ${vendorId}
      )
      returning ${PRICE}
    `.firstOrThrow();
  });
}

/* Customers */

/**
 * Every customer with the number and the sum of their payments, the
 * largest sum first.
 *
 * @server
 */
export function listCustomers(): CustomerWithTotals[] {
  return db.query<CustomerWithTotals>`
    select
      c.id,
      c.email,
      c.name,
      c.userId,
      c.vendor,
      c.vendorId,
      count(p.id)::int as payments,
      coalesce(sum(p.grossCents), 0)::float8 as grossCents
    from billing.customers c
    left join billing.payments p on p.customerId = c.id
    group by c.id
    order by grossCents desc, c.email, c.id
  `.all();
}

/**
 * One page of the customers whose email or name contains the filter's
 * text, each with the number and the sum of their payments, the largest
 * sum first. Customers with the same sum are in the order of their email,
 * then their id, so a customer is on one page only.
 *
 * @server
 */
export function pageCustomers(filter: CustomerFilter = {}): CustomerPage {
  const text = containing(filter.text);

  const total = countOf(db.query<{ count: number }>`
    select count(*)::int as count
    from billing.customers c
    where coalesce(c.email, '') ilike ${text}
      or coalesce(c.name, '') ilike ${text}
  `.first());

  const count = pageCount(total, filter.page);

  const customers = db.query<CustomerWithTotals>`
    select
      c.id,
      c.email,
      c.name,
      c.userId,
      c.vendor,
      c.vendorId,
      count(p.id)::int as payments,
      coalesce(sum(p.grossCents), 0)::float8 as grossCents
    from billing.customers c
    left join billing.payments p on p.customerId = c.id
    where coalesce(c.email, '') ilike ${text}
      or coalesce(c.name, '') ilike ${text}
    group by c.id
    order by
      grossCents desc,
      c.email,
      c.id
    limit ${PAGE_SIZE}
    offset ${(count.page - 1) * PAGE_SIZE}
  `.all();

  return { customers, ...count };
}

/** @server */
export function findCustomer(id: string): Customer {
  return db.query<Customer>`
    select ${CUSTOMER}
    from billing.customers
    where id = ${id}
  `.firstOrThrow(new NotFoundError("No customer has that id."));
}

/**
 * When a customer began: the earliest of the start of their subscriptions,
 * their payments and the day their row was added. A row added by an import
 * is newer than the customer, so the row's own day is only the last resort.
 * Throws a NotFoundError when no customer has the id.
 *
 * @server
 */
export function customerSince(id: string): Date {
  const row = db.query<{ since: Date }>`
    select
      least(
        c.createdAt,
        (select min(s.startedAt) from billing.subscriptions s where s.customerId = c.id),
        (select min(p.occurredAt) from billing.payments p where p.customerId = c.id)
      ) as since
    from billing.customers c
    where c.id = ${id}
  `.firstOrThrow(new NotFoundError("No customer has that id."));

  return row.since;
}

/**
 * Every payment and refund of a customer as one list, the newest first. A
 * refund's amounts are negative: grossCents is what went back to the
 * customer, feeCents is the part of the fee the vendor gave back, and
 * netCents is what left the bank. With a limit, that many.
 *
 * @server
 */
export function listCustomerActivity(customerId: string, limit?: number): CustomerActivity[] {
  const most = limit ? sql`limit ${limit}` : sql``;

  return db.query<CustomerActivity>`
    select
      a.kind,
      a.id,
      a.occurredAt,
      a.description,
      a.state,
      a.grossCents::float8 as grossCents,
      a.feeCents::float8 as feeCents,
      a.netCents::float8 as netCents,
      a.currency,
      a.vendorId
    from (
      select
        ${ActivityKind.Payment}::text as kind,
        p.id,
        p.occurredAt,
        p.description,
        ${PAYMENT_STATE} as state,
        p.grossCents,
        p.feeCents,
        p.netCents,
        p.currency,
        p.vendorId
      from billing.payments p
      ${REFUNDED}
      where p.customerId = ${customerId}

      union all

      select
        ${ActivityKind.Refund}::text as kind,
        r.id,
        r.occurredAt,
        p.description,
        null as state,
        -r.amountCents as grossCents,
        -r.feeRefundedCents as feeCents,
        r.feeRefundedCents - r.amountCents as netCents,
        p.currency,
        r.vendorId
      from billing.refunds r
      join billing.payments p on p.id = r.paymentId
      where p.customerId = ${customerId}
    ) a
    order by a.occurredAt desc, a.id desc
    ${most}
  `.all();
}

/**
 * The customer a vendor knows by vendorId, or undefined.
 *
 * @server
 */
export function findCustomerByVendorId(vendor: string, vendorId: string): Customer | undefined {
  return db.query<Customer>`
    select ${CUSTOMER}
    from billing.customers
    where vendor = ${vendor}
      and vendorId = ${vendorId}
  `.first();
}

/**
 * The customer the app matched to one of its users, or undefined. userId
 * is the user's id, a uuid.
 *
 * @server
 */
export function findCustomerByUserId(userId: string): Customer | undefined {
  return db.query<Customer>`
    select ${CUSTOMER}
    from billing.customers
    where userId = ${userId}
  `.first();
}

/**
 * The customer one of the app's users is, or null when the user has never
 * started a checkout and was matched to no customer. userId is the user's
 * id, a uuid.
 *
 * @server
 */
export function customerFor(userId: string): Customer | null {
  return findCustomerByUserId(userId) ?? null;
}

/* The row a CustomerInput names: by id, then by vendor id, then by user.
   A row looked for by its vendor id or its user is locked first, so two
   upserts of one customer at the same moment do not both add a row. */
function customerNamed(input: CustomerInput): Customer | undefined {
  if (input.id) {
    return findCustomer(input.id);
  }

  if (input.vendor && input.vendorId) {
    lockRow("customers", input.vendor, input.vendorId);

    return findCustomerByVendorId(input.vendor, input.vendorId);
  }

  if (input.userId) {
    lockRow("customers", "user", input.userId);

    return findCustomerByUserId(input.userId);
  }

  return undefined;
}

/**
 * Adds a customer or changes the one it names, and returns the row. A
 * field that is left out keeps the value the row has. Giving a customer who
 * has a running subscription a userId gives that user a plan, so
 * `onPlanChanged` is called in the same transaction.
 *
 * An email is stored only when it is one address of at most 254
 * characters, as isEmailAddress checks. Any other text is treated as an
 * email left out, so a row never holds text a mail program or a vendor
 * would read as two addresses.
 *
 * @server
 */
export function upsertCustomer(given: CustomerInput): Customer {
  const input = { ...given, email: isEmailAddress(given.email) ? given.email : undefined };

  return db.tx(() => {
    const existing = customerNamed(input);

    if (existing) {
      const userId = input.userId ?? existing.userId;
      const before = plansBefore(userId === existing.userId ? [] : [userId, existing.userId]);

      const saved = db.query<Customer>`
        update billing.customers
        set
          email = ${orNull(input.email) ?? existing.email},
          name = ${orNull(input.name) ?? existing.name},
          userId = ${userId},
          vendor = ${orNull(input.vendor) ?? existing.vendor},
          vendorId = ${orNull(input.vendorId) ?? existing.vendorId}
        where id = ${existing.id}
        returning ${CUSTOMER}
      `.firstOrThrow();

      reportPlanChanges(before);

      return saved;
    }

    return db.query<Customer>`
      insert into billing.customers (
        email,
        name,
        userId,
        vendor,
        vendorId
      ) values (
        ${orNull(input.email)},
        ${orNull(input.name)},
        ${input.userId ?? null},
        ${orNull(input.vendor)},
        ${orNull(input.vendorId)}
      )
      returning ${CUSTOMER}
    `.firstOrThrow();
  });
}

/* Subscriptions */

/**
 * Every subscription with its customer, product and price, the newest
 * first. With a customerId, the subscriptions of that customer.
 *
 * @server
 */
export function listSubscriptions(customerId?: string): SubscriptionWithDetails[] {
  const ofCustomer = customerId ? sql`where s.customerId = ${customerId}` : sql``;

  return db.query<SubscriptionWithDetails>`
    select
      s.id,
      s.customerId,
      s.priceId,
      s.status,
      s.startedAt,
      s.trialEndsAt,
      s.currentPeriodEndsAt,
      s.canceledAt,
      s.endedAt,
      s.quantity,
      s.vendor,
      s.vendorId,
      coalesce(c.email, '') as customerEmail,
      coalesce(c.name, '') as customerName,
      coalesce(pr.name, '') as productName,
      coalesce(p.amountCents, 0)::float8 as amountCents,
      coalesce(p.currency, '') as currency,
      p.interval
    from billing.subscriptions s
    join billing.customers c on c.id = s.customerId
    left join billing.prices p on p.id = s.priceId
    left join billing.products pr on pr.id = p.productId
    ${ofCustomer}
    order by s.id desc
  `.all();
}

/**
 * One page of the subscriptions whose customer or product contains the
 * filter's text and whose status is the filter's, the newest first. The
 * order is by id, which no two subscriptions share, so a subscription is on
 * one page only.
 *
 * @server
 */
export function pageSubscriptions(filter: SubscriptionFilter = {}): SubscriptionPage {
  const text = containing(filter.text);
  const status = filter.status ?? null;

  const matching = sql`
    from billing.subscriptions s
    join billing.customers c on c.id = s.customerId
    left join billing.prices p on p.id = s.priceId
    left join billing.products pr on pr.id = p.productId
    where (
        coalesce(c.email, '') ilike ${text}
        or coalesce(c.name, '') ilike ${text}
        or coalesce(pr.name, '') ilike ${text}
      )
      and (
        ${status}::text is null
        or s.status = ${status}::text
      )
  `;

  const total = countOf(db.query<{ count: number }>`
    select count(*)::int as count
    ${matching}
  `.first());

  const count = pageCount(total, filter.page);

  const subscriptions = db.query<SubscriptionWithDetails>`
    select
      s.id,
      s.customerId,
      s.priceId,
      s.status,
      s.startedAt,
      s.trialEndsAt,
      s.currentPeriodEndsAt,
      s.canceledAt,
      s.endedAt,
      s.quantity,
      s.vendor,
      s.vendorId,
      coalesce(c.email, '') as customerEmail,
      coalesce(c.name, '') as customerName,
      coalesce(pr.name, '') as productName,
      coalesce(p.amountCents, 0)::float8 as amountCents,
      coalesce(p.currency, '') as currency,
      p.interval
    ${matching}
    order by s.id desc
    limit ${PAGE_SIZE}
    offset ${(count.page - 1) * PAGE_SIZE}
  `.all();

  return { subscriptions, ...count };
}

/** @server */
export function findSubscription(id: string): Subscription {
  return db.query<Subscription>`
    select ${SUBSCRIPTION}
    from billing.subscriptions
    where id = ${id}
  `.firstOrThrow(new NotFoundError("No subscription has that id."));
}

/**
 * The subscription a vendor knows by vendorId, or undefined.
 *
 * @server
 */
export function findSubscriptionByVendorId(vendor: string, vendorId: string): Subscription | undefined {
  return db.query<Subscription>`
    select ${SUBSCRIPTION}
    from billing.subscriptions
    where vendor = ${vendor}
      and vendorId = ${vendorId}
  `.first();
}

function sameTime(a: Date | null, b: Date | null): boolean {
  return (a ? a.getTime() : 0) === (b ? b.getTime() : 0);
}

/* Plans */

/* The plan of a user: their newest running subscription with its price and
   product, or null. */
export function planOf(userId: string): Plan | null {
  const plan = db.query<Plan>`
    select
      s.id as subscriptionId,
      s.customerId,
      pr.id as productId,
      pr.name as productName,
      p.id as priceId,
      p.amountCents::float8 as amountCents,
      p.currency,
      p.interval,
      s.quantity,
      s.status,
      s.startedAt,
      s.trialEndsAt,
      s.currentPeriodEndsAt,
      s.canceledAt,
      s.vendor
    from billing.subscriptions s
    join billing.customers c on c.id = s.customerId
    join billing.prices p on p.id = s.priceId
    join billing.products pr on pr.id = p.productId
    where c.userId = ${userId}
      and s.status in (${RUNNING})
      and (s.endedAt is null or s.endedAt > now())
    order by s.startedAt desc, s.id desc
    limit 1
  `.first();

  return plan ?? null;
}

/**
 * The plan one of the app's users has: their running subscription with its
 * price and product, or null when they have none. A subscription is running
 * when it is trialing, active or pastDue and has not ended. One that is
 * incomplete, unpaid, paused or canceled is no plan. userId is the user's
 * id, a uuid. An app asks this wherever it decides what a user may use.
 *
 * @server
 */
export async function currentPlan(userId: string): Promise<Plan | null> {
  return planOf(userId);
}

function samePlan(a: Plan | null, b: Plan | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }

  return a.subscriptionId === b.subscriptionId
    && a.customerId === b.customerId
    && a.priceId === b.priceId
    && a.productName === b.productName
    && a.amountCents === b.amountCents
    && a.currency === b.currency
    && a.interval === b.interval
    && a.quantity === b.quantity
    && a.status === b.status
    && sameTime(a.startedAt, b.startedAt)
    && sameTime(a.trialEndsAt, b.trialEndsAt)
    && sameTime(a.currentPeriodEndsAt, b.currentPeriodEndsAt)
    && sameTime(a.canceledAt, b.canceledAt);
}

/** A user and the plan they had before a write. */
interface PlanBefore {
  userId: string;
  previous: Plan | null;
}

/* The plan each of these users has now, read before a write that may change
   it. With no `onPlanChanged` hook nothing is read. */
function plansBefore(userIds: (string | null)[]): PlanBefore[] {
  const before: PlanBefore[] = [];

  if (!billingHooks().onPlanChanged) {
    return before;
  }

  for (const userId of userIds) {
    if (userId && !before.some((each) => each.userId === userId)) {
      before.push({ userId, previous: planOf(userId) });
    }
  }

  return before;
}

/* Calls `onPlanChanged` for each user whose plan is not what it was before
   the write. It runs inside the transaction of the write. */
function reportPlanChanges(before: PlanBefore[]): void {
  for (const each of before) {
    const current = planOf(each.userId);

    if (!samePlan(each.previous, current)) {
      reportPlanChanged({ userId: each.userId, previous: each.previous, current });
    }
  }
}

/* The plan the user of each of these customers has now, read before a
   write to a subscription of theirs. With no `onPlanChanged` hook nothing
   is read. */
function plansOfCustomersBefore(customerIds: (string | undefined)[]): PlanBefore[] {
  if (!billingHooks().onPlanChanged) {
    return [];
  }

  const userIds: (string | null)[] = [];

  for (const customerId of customerIds) {
    if (customerId) {
      userIds.push(userIdOfCustomer(customerId));
    }
  }

  return plansBefore(userIds);
}

/* The user a customer is, or null. */
function userIdOfCustomer(customerId: string): string | null {
  const row = db.query<{ userId: string | null }>`
    select userId
    from billing.customers
    where id = ${customerId}
  `.first();

  return row ? row.userId : null;
}

/**
 * The plans a pricing page offers: every active recurring price of an
 * active product, with the product's name, description and features, the
 * lowest amount first.
 *
 * @server
 */
export function listPlans(): PlanForSale[] {
  return db.query<PlanForSale>`
    select
      p.id as priceId,
      pr.id as productId,
      pr.name,
      pr.description,
      ${FEATURES},
      p.amountCents::float8 as amountCents,
      p.currency,
      p.interval,
      pr.trialDays
    from billing.prices p
    join billing.products pr on pr.id = p.productId
    where p.active
      and pr.active
      and p.interval is not null
    order by p.amountCents, pr.name, p.id
  `.all();
}

/* The shape of a row id. Any other text names no row, and is refused before
   it reaches the database as a malformed id. */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The plan of listPlans() with a price id, or undefined when the id names
 * no price or names one that is not sold: an archived price, a price of an
 * archived product, or a price paid once.
 *
 * @server
 */
export function findPlanForSale(priceId: string): PlanForSale | undefined {
  if (!ID.test(priceId)) {
    return undefined;
  }

  return db.query<PlanForSale>`
    select
      p.id as priceId,
      pr.id as productId,
      pr.name,
      pr.description,
      ${FEATURES},
      p.amountCents::float8 as amountCents,
      p.currency,
      p.interval,
      pr.trialDays
    from billing.prices p
    join billing.products pr on pr.id = p.productId
    where p.id = ${priceId}
      and p.active
      and pr.active
      and p.interval is not null
  `.first();
}

/**
 * The days of trial a user gets when they subscribe to a plan: the
 * product's trialDays, or null when the product has no trial or the user
 * has had a trial of that product before. A user has had one when a
 * subscription of theirs to a price of the product has a trialEndsAt. A
 * visitor, with a userId of null, is shown the product's trial.
 *
 * @server
 */
export function trialDaysFor(userId: string | null, plan: PlanForSale): number | null {
  if (plan.trialDays === null || userId === null) {
    return plan.trialDays;
  }

  const had = db.query<{ id: string }>`
    select s.id
    from billing.subscriptions s
    join billing.customers c on c.id = s.customerId
    join billing.prices p on p.id = s.priceId
    where c.userId = ${userId}
      and p.productId = ${plan.productId}
      and s.trialEndsAt is not null
    limit 1
  `.first();

  return had ? null : plan.trialDays;
}

/* The plan with a price id, for a function that sells it. */
function priceForSale(priceId: string): PlanForSale {
  const plan = findPlanForSale(priceId);

  if (!plan) {
    throw new ValidationError("That price is no longer sold.");
  }

  return plan;
}

/**
 * A quantity a customer asked for as a whole number of one or more. Text
 * that is no such number, or nothing, is 1.
 */
export function quantityOf(asked: unknown): number {
  const quantity = Math.floor(Number(asked));

  return Number.isSafeInteger(quantity) && quantity >= 1 ? quantity : 1;
}

/* What a row of a subscription's history records. */
interface SubscriptionTerms {
  status: SubscriptionStatus;
  amountCents: number | null;
  interval: string | null;
  currency: string | null;
  quantity: number;
}

function sameTerms(a: SubscriptionTerms, b: SubscriptionTerms): boolean {
  return a.status === b.status
    && a.amountCents === b.amountCents
    && a.interval === b.interval
    && a.currency === b.currency
    && a.quantity === b.quantity;
}

/*
 * Adds a row to the subscription's history when its status, price,
 * interval, currency or quantity differs from the last row, and when it has
 * no row yet. `at` is when the change took effect. It is called inside the
 * transaction that writes the subscription, so the subscription and its
 * history commit together.
 */
function recordSubscriptionChange(subscriptionId: string, at: Date): void {
  const now = db.query<SubscriptionTerms>`
    select
      s.status,
      p.amountCents::float8 as amountCents,
      p.interval,
      p.currency,
      s.quantity
    from billing.subscriptions s
    left join billing.prices p on p.id = s.priceId
    where s.id = ${subscriptionId}
  `.firstOrThrow();

  const last = db.query<SubscriptionTerms>`
    select
      status,
      amountCents::float8 as amountCents,
      interval,
      currency,
      quantity
    from billing.subscriptionChanges
    where subscriptionId = ${subscriptionId}
    order by
      occurredAt desc,
      id desc
    limit 1
  `.first();

  if (last && sameTerms(last, now)) {
    return;
  }

  db.query`
    insert into billing.subscriptionChanges (
      subscriptionId,
      occurredAt,
      status,
      amountCents,
      interval,
      currency,
      quantity
    ) values (
      ${subscriptionId},
      ${at},
      ${now.status},
      ${now.amountCents},
      ${now.interval},
      ${now.currency},
      ${now.quantity}
    )
  `;
}

/**
 * The history of subscriptions, the oldest change first: a row for each
 * subscription when it was added and a row each time its status, price,
 * interval, currency or quantity changed. A subscription's terms at a
 * moment are its last row at or before that moment. With a subscriptionId,
 * the rows of that subscription. `from` and `until` keep the rows whose
 * occurredAt is at or after `from` and before `until`.
 *
 * @server
 */
export function listSubscriptionChanges(filter: SubscriptionChangeFilter = {}): SubscriptionChange[] {
  const subscriptionId = filter.subscriptionId ?? null;
  const from = filter.from ?? null;
  const until = filter.until ?? null;

  return db.query<SubscriptionChange>`
    select
      id,
      subscriptionId,
      occurredAt,
      status,
      amountCents::float8 as amountCents,
      interval,
      currency,
      quantity
    from billing.subscriptionChanges
    where (${subscriptionId}::uuid is null or subscriptionId = ${subscriptionId}::uuid)
      and (${from}::timestamptz is null or occurredAt >= ${from}::timestamptz)
      and (${until}::timestamptz is null or occurredAt < ${until}::timestamptz)
    order by
      occurredAt,
      id
  `.all();
}

/**
 * Adds a subscription or changes the one it names, and returns the row.
 * A row is added to the subscription's history when it is new or its
 * status, price or quantity changed (see listSubscriptionChanges).
 * priceId, startedAt, trialEndsAt, currentPeriodEndsAt, canceledAt, endedAt
 * and quantity keep the value the row has when they are left out. On a new
 * row they are null, startedAt is now, and quantity is 1. When the row is
 * new, or its status, price, quantity or dates changed,
 * `onSubscriptionChanged` is called in the same transaction. When the write
 * changes the plan of the customer's user, `onPlanChanged` is called in the
 * same transaction too.
 *
 * @server
 */
export async function upsertSubscription(input: SubscriptionInput): Promise<Subscription> {
  const vendor = orNull(input.vendor);
  const vendorId = orNull(input.vendorId);
  const quantity = input.quantity;

  if (quantity !== undefined && (!Number.isInteger(quantity) || quantity < 0)) {
    throw new ValidationError("A subscription's quantity must be a whole number, zero or more.");
  }

  return await db.tx(async () => {
    let existing: Subscription | undefined;
    let saved: Subscription;

    if (input.id) {
      existing = findSubscription(input.id);
    }
    else if (vendor && vendorId) {
      lockRow("subscriptions", vendor, vendorId);
      existing = findSubscriptionByVendorId(vendor, vendorId);
    }

    const before = plansOfCustomersBefore([input.customerId, existing?.customerId]);

    if (existing) {
      saved = db.query<Subscription>`
        update billing.subscriptions
        set
          customerId = ${input.customerId},
          priceId = ${input.priceId === undefined ? existing.priceId : input.priceId},
          status = ${input.status},
          startedAt = ${input.startedAt ?? existing.startedAt},
          trialEndsAt = ${input.trialEndsAt === undefined ? existing.trialEndsAt : input.trialEndsAt},
          currentPeriodEndsAt = ${input.currentPeriodEndsAt === undefined ? existing.currentPeriodEndsAt : input.currentPeriodEndsAt},
          canceledAt = ${input.canceledAt === undefined ? existing.canceledAt : input.canceledAt},
          endedAt = ${input.endedAt === undefined ? existing.endedAt : input.endedAt},
          quantity = ${quantity ?? existing.quantity},
          vendor = ${vendor ?? existing.vendor},
          vendorId = ${vendorId ?? existing.vendorId}
        where id = ${existing.id}
        returning ${SUBSCRIPTION}
      `.firstOrThrow();
    }
    else {
      saved = db.query<Subscription>`
        insert into billing.subscriptions (
          customerId,
          priceId,
          status,
          startedAt,
          trialEndsAt,
          currentPeriodEndsAt,
          canceledAt,
          endedAt,
          quantity,
          vendor,
          vendorId
        ) values (
          ${input.customerId},
          ${input.priceId ?? null},
          ${input.status},
          ${input.startedAt ?? new Date()},
          ${input.trialEndsAt ?? null},
          ${input.currentPeriodEndsAt ?? null},
          ${input.canceledAt ?? null},
          ${input.endedAt ?? null},
          ${quantity ?? 1},
          ${vendor},
          ${vendorId}
        )
        returning ${SUBSCRIPTION}
      `.firstOrThrow();
    }

    recordSubscriptionChange(saved.id, input.changedAt ?? (existing ? new Date() : saved.startedAt));

    const changed = !existing
      || existing.status !== saved.status
      || existing.priceId !== saved.priceId
      || !sameTime(existing.startedAt, saved.startedAt)
      || !sameTime(existing.trialEndsAt, saved.trialEndsAt)
      || !sameTime(existing.currentPeriodEndsAt, saved.currentPeriodEndsAt)
      || !sameTime(existing.canceledAt, saved.canceledAt)
      || !sameTime(existing.endedAt, saved.endedAt)
      || existing.quantity !== saved.quantity;

    const hook = billingHooks().onSubscriptionChanged;

    if (changed && hook) {
      await hook(saved);
    }

    reportPlanChanges(before);

    return saved;
  });
}

/**
 * Cancels a subscription in billing's record and returns the row. It calls
 * the app's `authorize` hook with `BillingAction.ManageSubscriptions` first.
 * With `at: "now"` the subscription ends at once: its status is canceled
 * and endedAt is now. With `at: "periodEnd"` it keeps its status and runs
 * until the period that is paid for ends: endedAt is its
 * currentPeriodEndsAt, and from that moment recurringCents counts nothing
 * for it. Its history gets no row for that end, so whoever reads the
 * history reads the end from endedAt. Both set canceledAt to now and keep a
 * canceledAt the row already has. The row is written by upsertSubscription in the same
 * transaction, so the history row and the `onSubscriptionChanged` and
 * `onPlanChanged` hooks are the ones of that function.
 *
 * A subscription that is already canceled, or already set to end at its
 * period's end when that is asked again, is returned as it is: nothing is
 * written and no hook is called. `at: "periodEnd"` throws a ValidationError
 * for a subscription with no currentPeriodEndsAt, because it has no period
 * to end at. Throws a NotFoundError when no subscription has the id.
 *
 * No vendor is called. A subscription a vendor bills is canceled at the
 * vendor, and the vendor package records it.
 *
 * @server
 */
export async function cancelSubscription(
  id: string,
  options: { at: "now" | "periodEnd" },
): Promise<Subscription> {
  authorize(BillingAction.ManageSubscriptions);

  return await cancelSubscriptionRecord(id, options);
}

/**
 * The subscription with an id, read inside a transaction and locked until
 * the transaction ends, so two changes of one subscription happen one after
 * the other: two cancels, or a cancel and a renewal. It takes the lock
 * upsertSubscription takes for a vendor's subscription first, so a write
 * from the vendor waits too.
 *
 * @server
 */
export function lockSubscription(id: string): Subscription {
  const found = findSubscription(id);

  if (found.vendor && found.vendorId) {
    lockRow("subscriptions", found.vendor, found.vendorId);
  }

  return db.query<Subscription>`
    select ${SUBSCRIPTION}
    from billing.subscriptions
    where id = ${id}
    for update
  `.firstOrThrow(new NotFoundError("No subscription has that id."));
}

/**
 * What cancelSubscription does once the action is allowed. The customer's
 * own cancel calls it after its own check.
 *
 * @server
 */
export async function cancelSubscriptionRecord(
  id: string,
  options: { at: "now" | "periodEnd" },
): Promise<Subscription> {
  return await db.tx(async () => {
    const stored = lockSubscription(id);

    if (stored.status === SubscriptionStatus.Canceled) {
      return stored;
    }

    const now = new Date();
    const ended = stored.endedAt !== null && stored.endedAt.getTime() <= now.getTime();

    if (options.at === "now") {
      return await upsertSubscription({
        id: stored.id,
        customerId: stored.customerId,
        status: SubscriptionStatus.Canceled,
        canceledAt: stored.canceledAt ?? now,
        endedAt: ended ? stored.endedAt : now,
      });
    }

    if (ended) {
      return stored;
    }

    if (stored.currentPeriodEndsAt === null) {
      throw new ValidationError(
        "A subscription with no currentPeriodEndsAt has no period to end at. Cancel it with at: \"now\".",
      );
    }

    if (stored.canceledAt !== null && sameTime(stored.endedAt, stored.currentPeriodEndsAt)) {
      return stored;
    }

    return await upsertSubscription({
      id: stored.id,
      customerId: stored.customerId,
      status: stored.status,
      canceledAt: stored.canceledAt ?? now,
      endedAt: stored.currentPeriodEndsAt,
    });
  });
}

/**
 * Undoes a cancel at the period's end in billing's record and returns the
 * row: canceledAt and endedAt are cleared, so the subscription renews
 * again. It calls the app's `authorize` hook with
 * `BillingAction.ManageSubscriptions` first. A subscription with no cancel
 * asked for is returned as it is: nothing is written and no hook is called.
 * One that is canceled or has ended throws a ValidationError, because a new
 * subscription is started for it instead. No vendor is called.
 *
 * @server
 */
export async function resumeSubscription(id: string): Promise<Subscription> {
  authorize(BillingAction.ManageSubscriptions);

  return await resumeSubscriptionRecord(id);
}

/**
 * What resumeSubscription does once the action is allowed.
 *
 * @server
 */
export async function resumeSubscriptionRecord(id: string): Promise<Subscription> {
  return await db.tx(async () => {
    const stored = lockSubscription(id);
    const ended = stored.endedAt !== null && stored.endedAt.getTime() <= Date.now();

    if (stored.status === SubscriptionStatus.Canceled || ended) {
      throw new ValidationError("This subscription has ended. Start a new one from the plans.");
    }

    if (stored.canceledAt === null && stored.endedAt === null) {
      return stored;
    }

    return await upsertSubscription({
      id: stored.id,
      customerId: stored.customerId,
      status: stored.status,
      canceledAt: null,
      endedAt: null,
    });
  });
}

/**
 * Moves a subscription to another price or quantity in billing's record
 * and returns the row. The change takes effect at once and nothing is
 * charged for it: the period that is paid for keeps its end, and the next
 * renewal charges the new price. The row is written by upsertSubscription,
 * so the history gets a row and the hooks are the ones of that function. A
 * subscription that is canceled or has ended throws a ValidationError, and
 * so does a price that is not sold. No vendor is called and no action is
 * checked: the caller checks its own.
 *
 * @server
 */
export async function changeSubscriptionPlan(id: string, priceId: string, quantity: number): Promise<Subscription> {
  const price = priceForSale(priceId);

  return await db.tx(async () => {
    const stored = lockSubscription(id);
    const ended = stored.endedAt !== null && stored.endedAt.getTime() <= Date.now();

    if (stored.status === SubscriptionStatus.Canceled || ended) {
      throw new ValidationError("This subscription has ended. Start a new one from the plans.");
    }

    if (stored.priceId === price.priceId && stored.quantity === quantity) {
      return stored;
    }

    return await upsertSubscription({
      id: stored.id,
      customerId: stored.customerId,
      status: stored.status,
      priceId: price.priceId,
      quantity,
    });
  });
}

/* Payments */

/**
 * Payments with their customers, the newest first. With a limit, that
 * many.
 *
 * @server
 */
export function listPayments(limit?: number): PaymentWithCustomer[] {
  const most = limit ? sql`limit ${limit}` : sql``;

  return db.query<PaymentWithCustomer>`
    select
      ${PAYMENT},
      coalesce(c.email, '') as customerEmail,
      coalesce(c.name, '') as customerName
    from billing.payments p
    ${REFUNDED}
    left join billing.customers c on c.id = p.customerId
    order by p.occurredAt desc, p.id desc
    ${most}
  `.all();
}

/**
 * One page of the payments whose customer, description or vendor id
 * contains the filter's text and whose state is the filter's, the newest
 * first. Payments of the same moment are in the order of their id, so a
 * payment is on one page only.
 *
 * @server
 */
export function pagePayments(filter: PaymentFilter = {}): PaymentPage {
  const text = containing(filter.text);
  const state = filter.state ?? null;

  const matching = sql`
    from billing.payments p
    ${REFUNDED}
    left join billing.customers c on c.id = p.customerId
    where (
        coalesce(c.email, '') ilike ${text}
        or coalesce(c.name, '') ilike ${text}
        or p.description ilike ${text}
        or p.vendorId ilike ${text}
      )
      and (
        ${state}::text is null
        or ${PAYMENT_STATE} = ${state}::text
      )
  `;

  const total = countOf(db.query<{ count: number }>`
    select count(*)::int as count
    ${matching}
  `.first());

  const count = pageCount(total, filter.page);

  const payments = db.query<PaymentWithCustomer>`
    select
      ${PAYMENT},
      coalesce(c.email, '') as customerEmail,
      coalesce(c.name, '') as customerName
    ${matching}
    order by
      p.occurredAt desc,
      p.id desc
    limit ${PAGE_SIZE}
    offset ${(count.page - 1) * PAGE_SIZE}
  `.all();

  return { payments, ...count };
}

/** @server */
export function findPayment(id: string): Payment {
  return db.query<Payment>`
    select ${PAYMENT}
    from billing.payments p
    ${REFUNDED}
    where p.id = ${id}
  `.firstOrThrow(new NotFoundError("No payment has that id."));
}

/**
 * The payment a vendor knows by vendorId, or undefined.
 *
 * @server
 */
export function findPaymentByVendorId(vendor: string, vendorId: string): Payment | undefined {
  return db.query<Payment>`
    select ${PAYMENT}
    from billing.payments p
    ${REFUNDED}
    where p.vendor = ${vendor}
      and p.vendorId = ${vendorId}
  `.first();
}

/**
 * Records a payment that was paid. The first time a vendor and vendorId
 * are seen, the payment is inserted and `onPaid` is called with it, both
 * in one transaction, so a hook that throws leaves no payment. Seen again,
 * nothing changes and no hook is called.
 *
 * The vendor package calls this once per payment, when the fee is known,
 * so `onPaid` always has gross, fee and net. Net is gross less fee, and the
 * database works it out. A payment of a subscription is by the
 * subscription's customer: a customerId that is left out is taken from the
 * subscription, and one that names another customer is refused.
 *
 * @server
 */
export async function recordPayment(input: PaymentInput): Promise<Recorded<Payment>> {
  const fee = input.feeCents ?? 0;
  const tax = input.taxCents ?? 0;

  checkVendor(input.vendor, input.vendorId);
  checkCents(input.grossCents, "A payment");
  checkCents(fee, "A fee");
  checkCents(tax, "A tax");

  return await db.tx(async () => {
    let customerId = input.customerId ?? null;

    if (input.subscriptionId && !customerId) {
      customerId = findSubscription(input.subscriptionId).customerId;
    }

    const added = db.query<{ id: string }>`
      insert into billing.payments (
        customerId,
        subscriptionId,
        occurredAt,
        grossCents,
        feeCents,
        taxCents,
        currency,
        description,
        vendor,
        vendorId
      ) values (
        ${customerId},
        ${input.subscriptionId ?? null},
        ${input.occurredAt ?? new Date()},
        ${input.grossCents},
        ${fee},
        ${tax},
        ${input.currency ?? billingOptions().currency},
        ${orNull(input.description)},
        ${input.vendor},
        ${input.vendorId}
      )
      on conflict (vendor, vendorId) do nothing
      returning id
    `.first();

    if (!added) {
      const seen = findPaymentByVendorId(input.vendor, input.vendorId);

      if (!seen) {
        throw new Error("@elements/billing: the payment was neither inserted nor found.");
      }

      return { record: seen, isNew: false };
    }

    const inserted = findPayment(added.id);
    const hook = billingHooks().onPaid;

    if (hook) {
      await hook(inserted);
    }

    return { record: inserted, isNew: true };
  });
}

/* Refunds */

/**
 * Refunds, the newest first. With a paymentId, the refunds of that
 * payment.
 *
 * @server
 */
export function listRefunds(paymentId?: string): Refund[] {
  const ofPayment = paymentId ? sql`where paymentId = ${paymentId}` : sql``;

  return db.query<Refund>`
    select ${REFUND}
    from billing.refunds
    ${ofPayment}
    order by occurredAt desc, id desc
  `.all();
}

/**
 * The refund a vendor knows by vendorId, or undefined.
 *
 * @server
 */
export function findRefundByVendorId(vendor: string, vendorId: string): Refund | undefined {
  return db.query<Refund>`
    select ${REFUND}
    from billing.refunds
    where vendor = ${vendor}
      and vendorId = ${vendorId}
  `.first();
}

/**
 * Records a refund of a payment. The first time a vendor and vendorId are
 * seen, the refund is inserted and `onRefunded` is called with the refund
 * and the payment, both in one transaction. The payment it is given has
 * the new refundedCents and state. Seen again, nothing changes and no hook
 * is called.
 *
 * @server
 */
export async function recordRefund(input: RefundInput): Promise<Recorded<Refund>> {
  const feeRefunded = input.feeRefundedCents ?? 0;

  checkVendor(input.vendor, input.vendorId);
  checkCents(input.amountCents, "A refund");
  checkCents(feeRefunded, "A refunded fee");

  return await db.tx(async () => {
    const inserted = db.query<Refund>`
      insert into billing.refunds (
        paymentId,
        occurredAt,
        amountCents,
        feeRefundedCents,
        vendor,
        vendorId
      ) values (
        ${input.paymentId},
        ${input.occurredAt ?? new Date()},
        ${input.amountCents},
        ${feeRefunded},
        ${input.vendor},
        ${input.vendorId}
      )
      on conflict (vendor, vendorId) do nothing
      returning ${REFUND}
    `.first();

    if (!inserted) {
      const seen = findRefundByVendorId(input.vendor, input.vendorId);

      if (!seen) {
        throw new Error("@elements/billing: the refund was neither inserted nor found.");
      }

      return { record: seen, isNew: false };
    }

    const payment = findPayment(input.paymentId);
    const hook = billingHooks().onRefunded;

    if (hook) {
      await hook(inserted, payment);
    }

    return { record: inserted, isNew: true };
  });
}

/* Payouts */

/**
 * Payouts, the newest first.
 *
 * @server
 */
export function listPayouts(): Payout[] {
  return db.query<Payout>`
    select ${PAYOUT}
    from billing.payouts
    order by occurredAt desc, id desc
  `.all();
}

/**
 * One page of the payouts whose status is the filter's, the newest first.
 * Payouts of the same moment are in the order of their id, so a payout is
 * on one page only.
 *
 * @server
 */
export function pagePayouts(filter: PayoutFilter = {}): PayoutPage {
  const status = filter.status ?? null;

  const total = countOf(db.query<{ count: number }>`
    select count(*)::int as count
    from billing.payouts
    where ${status}::text is null
      or status = ${status}::text
  `.first());

  const count = pageCount(total, filter.page);

  const payouts = db.query<Payout>`
    select ${PAYOUT}
    from billing.payouts
    where ${status}::text is null
      or status = ${status}::text
    order by
      occurredAt desc,
      id desc
    limit ${PAGE_SIZE}
    offset ${(count.page - 1) * PAGE_SIZE}
  `.all();

  return { payouts, ...count };
}

/**
 * The payout a vendor knows by vendorId, or undefined.
 *
 * @server
 */
export function findPayoutByVendorId(vendor: string, vendorId: string): Payout | undefined {
  return db.query<Payout>`
    select ${PAYOUT}
    from billing.payouts
    where vendor = ${vendor}
      and vendorId = ${vendorId}
  `.first();
}

/**
 * Records a payout to the bank. The first time a vendor and vendorId are
 * seen, the payout is inserted and `onPayout` is called with it, both in
 * one transaction. Seen again, nothing changes and no hook is called.
 *
 * @server
 */
export async function recordPayout(input: PayoutInput): Promise<Recorded<Payout>> {
  checkVendor(input.vendor, input.vendorId);
  checkCents(input.amountCents, "A payout");

  return await db.tx(async () => {
    const inserted = db.query<Payout>`
      insert into billing.payouts (
        occurredAt,
        arrivalOn,
        amountCents,
        currency,
        status,
        vendor,
        vendorId
      ) values (
        ${input.occurredAt ?? new Date()},
        ${input.arrivalOn ?? null}::date,
        ${input.amountCents},
        ${input.currency ?? billingOptions().currency},
        ${input.status ?? PayoutStatus.Paid},
        ${input.vendor},
        ${input.vendorId}
      )
      on conflict (vendor, vendorId) do nothing
      returning ${PAYOUT}
    `.first();

    if (!inserted) {
      const seen = findPayoutByVendorId(input.vendor, input.vendorId);

      if (!seen) {
        throw new Error("@elements/billing: the payout was neither inserted nor found.");
      }

      return { record: seen, isNew: false };
    }

    const hook = billingHooks().onPayout;

    if (hook) {
      await hook(inserted);
    }

    return { record: inserted, isNew: true };
  });
}

/**
 * Changes the status of a recorded payout and returns the payout, such as a
 * payout in transit that the bank then refuses. When the status differs
 * from the one stored, `onPayoutChanged` is called in the same transaction
 * with the payout as it is now and the status it had, so an app can reverse
 * what it posted for the payout, and a hook that throws leaves the status as
 * it was. A status equal to the one stored changes nothing and calls no
 * hook. Throws a NotFoundError when no payout has the id.
 *
 * @server
 */
export async function changePayoutStatus(id: string, status: PayoutStatus): Promise<Payout> {
  return await db.tx(async () => {
    // The row is locked, so two changes of one payout happen one after the other.
    const stored = db.query<Payout>`
      select ${PAYOUT}
      from billing.payouts
      where id = ${id}
      for update
    `.firstOrThrow(new NotFoundError("No payout has that id."));

    if (stored.status === status) {
      return stored;
    }

    const payout = db.query<Payout>`
      update billing.payouts
      set status = ${status}
      where id = ${id}
      returning ${PAYOUT}
    `.firstOrThrow();

    const hook = billingHooks().onPayoutChanged;

    if (hook) {
      await hook({ payout, previousStatus: stored.status });
    }

    return payout;
  });
}

/* Events */

/**
 * Marks a vendor event, such as a webhook delivery, as handled. kind is the
 * vendor's own name for the event, such as "charge.succeeded". Returns
 * true the first time an event is seen and false after that. A vendor
 * package calls it at the top of the `db.tx()` that handles the event, so
 * an event whose handling throws is not marked.
 *
 * @server
 */
export function recordEvent(vendor: string, vendorId: string, kind: string): boolean {
  checkVendor(vendor, vendorId);

  const inserted = db.query<{ id: string }>`
    insert into billing.events (
      vendor,
      vendorId,
      kind
    ) values (
      ${vendor},
      ${vendorId},
      ${kind}
    )
    on conflict (vendor, vendorId) do nothing
    returning id
  `.first();

  return inserted !== undefined;
}

/* Summaries */

/**
 * Recurring revenue per month: the sum of what each subscription adds, as
 * `recurringCents` in ./models tells it. That function is the one
 * definition of recurring revenue, so this figure and the figure of a
 * package that calls the same function agree. A subscription is paying when
 * its status is active or pastDue and it has not ended. One that is
 * trialing pays nothing yet, so it adds nothing to the revenue and is
 * counted in `trials` instead. A subscription whose endedAt has passed
 * counts in neither. Only subscriptions priced in the `currency` option
 * are counted, so the sum is an amount of one currency.
 *
 * @server
 */
export function monthlyRecurringRevenue(): RecurringRevenue {
  const currency = billingOptions().currency;

  const rows = db.query<RecurringTerms>`
    select
      s.status,
      p.amountCents,
      p.interval,
      s.quantity,
      s.endedAt
    from billing.subscriptions s
    join billing.prices p on p.id = s.priceId
    where s.status in (${RUNNING})
      and (s.endedAt is null or s.endedAt > now())
      and p.interval is not null
      and p.currency = ${currency}
  `.all();

  let monthlyCents = 0;
  let subscriptions = 0;
  let trials = 0;

  for (const row of rows) {
    if (isPaying(row.status)) {
      monthlyCents += recurringCents(row);
      subscriptions += 1;
    }
    else {
      trials += 1;
    }
  }

  return { monthlyCents, subscriptions, trials, currency };
}

/**
 * The payments and refunds of each of the last months, the oldest first,
 * ending with the month of `until`. A month with no payment has zeros. A
 * month is a UTC month whatever time zone the database session has, as a
 * day is a UTC day on billing's pages.
 *
 * @server
 */
export function paymentsByMonth(months: number = 12, until: Date = new Date()): MonthOfPayments[] {
  return db.query<MonthOfPayments>`
    with months as (
      select generate_series(
        date_trunc('month', ${until}::timestamptz at time zone 'UTC') - make_interval(months => ${months - 1}::int),
        date_trunc('month', ${until}::timestamptz at time zone 'UTC'),
        interval '1 month'
      ) as startsAt
    ),
    paid as (
      select
        date_trunc('month', occurredAt at time zone 'UTC') as startsAt,
        count(*) as payments,
        sum(grossCents) as grossCents,
        sum(feeCents) as feeCents,
        sum(netCents) as netCents
      from billing.payments
      group by 1
    ),
    refunded as (
      select
        date_trunc('month', occurredAt at time zone 'UTC') as startsAt,
        sum(amountCents) as refundedCents
      from billing.refunds
      group by 1
    )
    select
      to_char(m.startsAt, 'YYYY-MM') as month,
      coalesce(p.payments, 0)::int as payments,
      coalesce(p.grossCents, 0)::float8 as grossCents,
      coalesce(p.feeCents, 0)::float8 as feeCents,
      coalesce(p.netCents, 0)::float8 as netCents,
      coalesce(r.refundedCents, 0)::float8 as refundedCents
    from months m
    left join paid p on p.startsAt = m.startsAt
    left join refunded r on r.startsAt = m.startsAt
    order by m.startsAt
  `.all();
}
