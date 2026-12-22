import { NotFoundError, Sql, ValidationError, db, sql } from "@elements/app";
import { billingHooks, billingOptions } from "./configure";
import {
  Buyer,
  CheckoutUrls,
  Customer,
  CustomerActivity,
  CustomerInput,
  CustomerWithTotals,
  MonthOfPayments,
  Payment,
  PaymentInput,
  PaymentWithCustomer,
  Payout,
  PayoutInput,
  Price,
  PriceInput,
  PriceWithProduct,
  Product,
  ProductInput,
  Recorded,
  RecurringRevenue,
  Refund,
  RefundInput,
  Subscription,
  SubscriptionInput,
  SubscriptionWithDetails,
} from "./models";

/* The columns of each table that its model holds, in one place so every
   query of a table returns the same row. */
const PRODUCT: Sql = sql`
  id,
  name,
  kind,
  active,
  vendor,
  vendorId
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

const SUBSCRIPTION: Sql = sql`
  id,
  customerId,
  priceId,
  status,
  currentPeriodEnd,
  canceledAt,
  startedAt,
  trialEnd,
  quantity,
  endedAt,
  vendor,
  vendorId
`;

const PAYMENT: Sql = sql`
  id,
  customerId,
  subscriptionId,
  occurredAt,
  grossCents,
  feeCents,
  taxCents,
  netCents,
  currency,
  description,
  vendor,
  vendorId,
  status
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
  vendor,
  vendorId,
  status
`;

function checkCents(cents: number, what: string): void {
  if (!Number.isInteger(cents)) {
    throw new ValidationError(`${what} must be a whole number of cents.`);
  }
}

/* A vendor record is named by both its vendor and its id there. */
function checkVendor(vendor: string, vendorId: string): void {
  if (!vendor || !vendorId) {
    throw new ValidationError("A record needs a vendor and a vendorId.");
  }
}

/* Products */

/** @server */
export function listProducts(): Product[] {
  return db.query<Product>`
    select ${PRODUCT}
    from billing.products
    order by name, id
  `.all();
}

/** @server */
export function findProduct(id: string): Product {
  return db.query<Product>`
    select ${PRODUCT}
    from billing.products
    where id = ${id}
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
    from billing.products
    where vendor = ${vendor}
      and vendorId = ${vendorId}
      and vendorId <> ''
  `.first();
}

/**
 * Adds a product or changes the one it names, and returns the row.
 *
 * @server
 */
export function upsertProduct(input: ProductInput): Product {
  const vendor = input.vendor ?? "";
  const vendorId = input.vendorId ?? "";

  return db.tx(() => {
    const existing = input.id ? findProduct(input.id) : findProductByVendorId(vendor, vendorId);

    if (existing) {
      return db.query<Product>`
        update billing.products
        set
          name = ${input.name},
          kind = ${input.kind ?? existing.kind},
          active = ${input.active ?? existing.active},
          vendor = ${input.vendor ?? existing.vendor},
          vendorId = ${input.vendorId ?? existing.vendorId}
        where id = ${existing.id}
        returning ${PRODUCT}
      `.firstOrThrow();
    }

    return db.query<Product>`
      insert into billing.products (
        name,
        kind,
        active,
        vendor,
        vendorId
      ) values (
        ${input.name},
        ${input.kind ?? "one_time"},
        ${input.active ?? true},
        ${vendor},
        ${vendorId}
      )
      returning ${PRODUCT}
    `.firstOrThrow();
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
      and vendorId <> ''
  `.first();
}

/**
 * Adds a price or changes the one it names, and returns the row.
 *
 * @server
 */
export function upsertPrice(input: PriceInput): Price {
  const vendor = input.vendor ?? "";
  const vendorId = input.vendorId ?? "";

  checkCents(input.amountCents, "A price");

  return db.tx(() => {
    const existing = input.id ? findPrice(input.id) : findPriceByVendorId(vendor, vendorId);

    if (existing) {
      return db.query<Price>`
        update billing.prices
        set
          productId = ${input.productId},
          amountCents = ${input.amountCents},
          currency = ${input.currency ?? existing.currency},
          interval = ${input.interval === undefined ? existing.interval : input.interval},
          active = ${input.active ?? existing.active},
          vendor = ${input.vendor ?? existing.vendor},
          vendorId = ${input.vendorId ?? existing.vendorId}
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
 * netCents is what left the bank.
 *
 * @server
 */
export function listCustomerActivity(customerId: string): CustomerActivity[] {
  return db.query<CustomerActivity>`
    select
      a.kind,
      a.id,
      a.occurredAt,
      a.description,
      a.status,
      a.grossCents::float8 as grossCents,
      a.feeCents::float8 as feeCents,
      a.netCents::float8 as netCents,
      a.currency,
      a.vendorId
    from (
      select
        'payment' as kind,
        p.id,
        p.occurredAt,
        p.description,
        p.status,
        p.grossCents,
        p.feeCents,
        p.netCents,
        p.currency,
        p.vendorId
      from billing.payments p
      where p.customerId = ${customerId}

      union all

      select
        'refund' as kind,
        r.id,
        r.occurredAt,
        p.description,
        '' as status,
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
      and vendorId <> ''
  `.first();
}

/**
 * The customer the app matched to one of its users, or undefined. With
 * more than one, the customer added first.
 *
 * @server
 */
export function findCustomerByUserId(userId: string): Customer | undefined {
  return db.query<Customer>`
    select ${CUSTOMER}
    from billing.customers
    where userId = ${userId}
    order by id
    limit 1
  `.first();
}

/* The row a CustomerInput names: by id, then by vendor id, then by user. */
function customerFor(input: CustomerInput): Customer | undefined {
  if (input.id) {
    return findCustomer(input.id);
  }

  if (input.vendorId) {
    return findCustomerByVendorId(input.vendor ?? "", input.vendorId);
  }

  if (input.userId) {
    return findCustomerByUserId(input.userId);
  }

  return undefined;
}

/**
 * Adds a customer or changes the one it names, and returns the row. A
 * field that is left out keeps the value the row has.
 *
 * @server
 */
export function upsertCustomer(input: CustomerInput): Customer {
  return db.tx(() => {
    const existing = customerFor(input);

    if (existing) {
      return db.query<Customer>`
        update billing.customers
        set
          email = ${input.email ?? existing.email},
          name = ${input.name ?? existing.name},
          userId = ${input.userId ?? existing.userId},
          vendor = ${input.vendor ?? existing.vendor},
          vendorId = ${input.vendorId ?? existing.vendorId}
        where id = ${existing.id}
        returning ${CUSTOMER}
      `.firstOrThrow();
    }

    return db.query<Customer>`
      insert into billing.customers (
        email,
        name,
        userId,
        vendor,
        vendorId
      ) values (
        ${input.email ?? ""},
        ${input.name ?? ""},
        ${input.userId ?? null},
        ${input.vendor ?? ""},
        ${input.vendorId ?? ""}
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
      s.currentPeriodEnd,
      s.canceledAt,
      s.startedAt,
      s.trialEnd,
      s.quantity,
      s.endedAt,
      s.vendor,
      s.vendorId,
      c.email as customerEmail,
      c.name as customerName,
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
      and vendorId <> ''
  `.first();
}

/**
 * The subscription of one of the app's users, or undefined when the user
 * has none. A subscription that is being paid comes before one that has
 * ended, and a newer one before an older one.
 *
 * @server
 */
export function subscriptionOf(userId: string): Subscription | undefined {
  return db.query<Subscription>`
    select
      s.id,
      s.customerId,
      s.priceId,
      s.status,
      s.currentPeriodEnd,
      s.canceledAt,
      s.startedAt,
      s.trialEnd,
      s.quantity,
      s.endedAt,
      s.vendor,
      s.vendorId
    from billing.subscriptions s
    join billing.customers c on c.id = s.customerId
    where c.userId = ${userId}
    order by
      (s.status in ('active', 'trialing', 'past_due')) desc,
      s.id desc
    limit 1
  `.first();
}

function sameTime(a: Date | null, b: Date | null): boolean {
  return (a ? a.getTime() : 0) === (b ? b.getTime() : 0);
}

/**
 * Adds a subscription or changes the one it names, and returns the row.
 * priceId, currentPeriodEnd, canceledAt, startedAt, trialEnd, quantity and
 * endedAt keep the value the row has when they are left out. On a new row
 * they are null, and quantity is 1. When the row is new, or its status,
 * price, quantity or dates changed, `onSubscriptionChanged` is called in
 * the same transaction.
 *
 * @server
 */
export async function upsertSubscription(input: SubscriptionInput): Promise<Subscription> {
  const vendor = input.vendor ?? "";
  const vendorId = input.vendorId ?? "";
  const quantity = input.quantity;

  if (quantity !== undefined && (!Number.isInteger(quantity) || quantity < 0)) {
    throw new ValidationError("A subscription's quantity must be a whole number, zero or more.");
  }

  return await db.tx(async () => {
    const existing = input.id ? findSubscription(input.id) : findSubscriptionByVendorId(vendor, vendorId);
    let saved: Subscription;

    if (existing) {
      saved = db.query<Subscription>`
        update billing.subscriptions
        set
          customerId = ${input.customerId},
          priceId = ${input.priceId === undefined ? existing.priceId : input.priceId},
          status = ${input.status},
          currentPeriodEnd = ${input.currentPeriodEnd === undefined ? existing.currentPeriodEnd : input.currentPeriodEnd},
          canceledAt = ${input.canceledAt === undefined ? existing.canceledAt : input.canceledAt},
          startedAt = ${input.startedAt === undefined ? existing.startedAt : input.startedAt},
          trialEnd = ${input.trialEnd === undefined ? existing.trialEnd : input.trialEnd},
          quantity = ${quantity ?? existing.quantity},
          endedAt = ${input.endedAt === undefined ? existing.endedAt : input.endedAt},
          vendor = ${input.vendor ?? existing.vendor},
          vendorId = ${input.vendorId ?? existing.vendorId}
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
          currentPeriodEnd,
          canceledAt,
          startedAt,
          trialEnd,
          quantity,
          endedAt,
          vendor,
          vendorId
        ) values (
          ${input.customerId},
          ${input.priceId ?? null},
          ${input.status},
          ${input.currentPeriodEnd ?? null},
          ${input.canceledAt ?? null},
          ${input.startedAt ?? null},
          ${input.trialEnd ?? null},
          ${quantity ?? 1},
          ${input.endedAt ?? null},
          ${vendor},
          ${vendorId}
        )
        returning ${SUBSCRIPTION}
      `.firstOrThrow();
    }

    const changed = !existing
      || existing.status !== saved.status
      || existing.priceId !== saved.priceId
      || !sameTime(existing.currentPeriodEnd, saved.currentPeriodEnd)
      || !sameTime(existing.canceledAt, saved.canceledAt)
      || !sameTime(existing.startedAt, saved.startedAt)
      || !sameTime(existing.trialEnd, saved.trialEnd)
      || existing.quantity !== saved.quantity
      || !sameTime(existing.endedAt, saved.endedAt);

    const hook = billingHooks().onSubscriptionChanged;

    if (changed && hook) {
      await hook(saved);
    }

    return saved;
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
      p.status,
      coalesce(c.email, '') as customerEmail,
      coalesce(c.name, '') as customerName
    from billing.payments p
    left join billing.customers c on c.id = p.customerId
    order by p.occurredAt desc, p.id desc
    ${most}
  `.all();
}

/** @server */
export function findPayment(id: string): Payment {
  return db.query<Payment>`
    select ${PAYMENT}
    from billing.payments
    where id = ${id}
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
    from billing.payments
    where vendor = ${vendor}
      and vendorId = ${vendorId}
  `.first();
}

/**
 * Records a payment that was paid. The first time a vendor and vendorId
 * are seen, the payment is inserted and `onPaid` is called with it, both
 * in one transaction, so a hook that throws leaves no payment. Seen again,
 * nothing changes and no hook is called.
 *
 * The vendor package calls this once per payment, when the fee is known,
 * so `onPaid` always has gross, fee and net.
 *
 * @server
 */
export async function recordPayment(input: PaymentInput): Promise<Recorded<Payment>> {
  const fee = input.feeCents ?? 0;
  const tax = input.taxCents ?? 0;
  const net = input.netCents ?? input.grossCents - fee;

  checkVendor(input.vendor, input.vendorId);
  checkCents(input.grossCents, "A payment");
  checkCents(fee, "A fee");
  checkCents(tax, "A tax");
  checkCents(net, "A net amount");

  return await db.tx(async () => {
    const inserted = db.query<Payment>`
      insert into billing.payments (
        customerId,
        subscriptionId,
        occurredAt,
        grossCents,
        feeCents,
        taxCents,
        netCents,
        currency,
        description,
        vendor,
        vendorId
      ) values (
        ${input.customerId ?? null},
        ${input.subscriptionId ?? null},
        ${input.occurredAt ?? new Date()},
        ${input.grossCents},
        ${fee},
        ${tax},
        ${net},
        ${input.currency ?? billingOptions().currency},
        ${input.description ?? ""},
        ${input.vendor},
        ${input.vendorId}
      )
      on conflict (vendor, vendorId) do nothing
      returning ${PAYMENT}
    `.first();

    if (!inserted) {
      const seen = findPaymentByVendorId(input.vendor, input.vendorId);

      if (!seen) {
        throw new Error("@elements/billing: the payment was neither inserted nor found.");
      }

      return { record: seen, isNew: false };
    }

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

/** @server */
export function findRefund(id: string): Refund {
  return db.query<Refund>`
    select ${REFUND}
    from billing.refunds
    where id = ${id}
  `.firstOrThrow(new NotFoundError("No refund has that id."));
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
 * seen, the refund is inserted, the payment's status becomes "refunded" or
 * "partially_refunded", and `onRefunded` is called with the refund and the
 * payment, all in one transaction. Seen again, nothing changes and no hook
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

    const payment = db.query<Payment>`
      update billing.payments
      set status = case
        when (
          select sum(amountCents)
          from billing.refunds
          where paymentId = ${input.paymentId}
        ) >= grossCents then 'refunded'
        else 'partially_refunded'
      end
      where id = ${input.paymentId}
      returning ${PAYMENT}
    `.firstOrThrow();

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

/** @server */
export function findPayout(id: string): Payout {
  return db.query<Payout>`
    select ${PAYOUT}
    from billing.payouts
    where id = ${id}
  `.firstOrThrow(new NotFoundError("No payout has that id."));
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
        vendor,
        vendorId,
        status
      ) values (
        ${input.occurredAt ?? new Date()},
        ${input.arrivalOn ?? null}::date,
        ${input.amountCents},
        ${input.currency ?? billingOptions().currency},
        ${input.vendor},
        ${input.vendorId},
        ${input.status ?? "paid"}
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

/* Events */

/**
 * Marks a vendor event, such as a webhook delivery, as handled. Returns
 * true the first time an event is seen and false after that. A vendor
 * package calls it at the top of the `db.tx()` that handles the event, so
 * an event whose handling throws is not marked.
 *
 * @server
 */
export function recordEvent(vendor: string, vendorId: string, kind: string = ""): boolean {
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

/* Checkout */

/**
 * Starts a checkout of a price for a buyer and returns the URL to send the
 * buyer to. The buyer becomes a customer, matched by userId when one is
 * given, and the app's `checkout` hook makes the URL.
 *
 * @server
 */
export async function startCheckout(priceId: string, buyer: Buyer, urls?: CheckoutUrls): Promise<string> {
  const hook = billingHooks().checkout;

  if (!hook) {
    throw new Error("@elements/billing: pass a checkout function to billing.configure() to take payments.");
  }

  const price = findPrice(priceId);
  const product = findProduct(price.productId);

  const customer = upsertCustomer({
    userId: buyer.userId,
    email: buyer.email,
    name: buyer.name,
  });

  return await hook({ price, product, customer, ...urls });
}

/* Summaries */

/**
 * Recurring revenue per month: the price times the quantity of each
 * subscription that is paying, with a yearly price counted as a twelfth.
 * A subscription is paying when its status is active or past_due and it
 * has not ended. One that is trialing pays nothing yet, so it adds nothing
 * to the revenue and is counted in `trials` instead. A subscription whose
 * endedAt has passed counts in neither.
 *
 * @server
 */
export function monthlyRecurringRevenue(): RecurringRevenue {
  const row = db.query<{ monthlyCents: number; subscriptions: number; trials: number }>`
    select
      coalesce(sum(
        case
          when p.interval = 'year' then round(p.amountCents * s.quantity / 12.0)
          else p.amountCents * s.quantity
        end
      ) filter (where s.status in ('active', 'past_due')), 0)::float8 as monthlyCents,
      (count(s.id) filter (where s.status in ('active', 'past_due')))::int as subscriptions,
      (count(s.id) filter (where s.status = 'trialing'))::int as trials
    from billing.subscriptions s
    join billing.prices p on p.id = s.priceId
    where s.status in ('active', 'trialing', 'past_due')
      and (s.endedAt is null or s.endedAt > now())
      and p.interval is not null
  `.firstOrThrow();

  return { ...row, currency: billingOptions().currency };
}

/**
 * The payments and refunds of each of the last months, the oldest first,
 * ending with the month of `until`. A month with no payment has zeros.
 *
 * @server
 */
export function paymentsByMonth(months: number = 12, until: Date = new Date()): MonthOfPayments[] {
  return db.query<MonthOfPayments>`
    with months as (
      select generate_series(
        date_trunc('month', ${until}::timestamptz) - make_interval(months => ${months - 1}::int),
        date_trunc('month', ${until}::timestamptz),
        interval '1 month'
      ) as startsAt
    ),
    paid as (
      select
        date_trunc('month', occurredAt) as startsAt,
        count(*) as payments,
        sum(grossCents) as grossCents,
        sum(feeCents) as feeCents,
        sum(netCents) as netCents
      from billing.payments
      group by 1
    ),
    refunded as (
      select
        date_trunc('month', occurredAt) as startsAt,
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
