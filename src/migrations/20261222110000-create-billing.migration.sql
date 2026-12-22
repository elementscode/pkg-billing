-- create billing
--
-- What a business sells and what it was paid, in its own schema and with no
-- payment vendor named in it. A vendor package such as @elements/billing-stripe
-- fills these tables through the functions billing exports. vendor is the
-- vendor's name, such as 'stripe', and vendorId is the record's id there. A
-- row the app made itself has both empty. Money is whole cents.
--
-- Every statement can run twice without error, and names only the billing
-- schema.

create schema if not exists billing;

create or replace function billing.touchUpdatedAt()
returns trigger
language plpgsql
as $$
begin
  new.updatedAt = now();
  return new;
end;
$$;

create table if not exists billing.products (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  name text not null,

  -- A one_time product is bought once. A recurring product is a subscription.
  kind text not null default 'one_time' check (kind in ('one_time', 'recurring')),
  active boolean not null default true,
  vendor text not null default '',
  vendorId text not null default ''
);

create unique index if not exists productsVendor
  on billing.products (vendor, vendorId)
  where vendorId <> '';

create or replace trigger productsTouchUpdatedAt
  before update on billing.products
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.prices (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  productId uuid not null references billing.products (id),

  -- bigint, because an integer of cents stops at about $21 million.
  amountCents bigint not null check (amountCents >= 0),
  currency text not null default 'usd',

  -- null for a price paid once, else how often it is charged.
  interval text check (interval in ('month', 'year')),
  active boolean not null default true,
  vendor text not null default '',
  vendorId text not null default ''
);

create index if not exists pricesProductId on billing.prices (productId);

create unique index if not exists pricesVendor
  on billing.prices (vendor, vendorId)
  where vendorId <> '';

create or replace trigger pricesTouchUpdatedAt
  before update on billing.prices
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.customers (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  email text not null default '',
  name text not null default '',

  -- The app's own id for the person, filled by the app. It is text and has
  -- no foreign key, because the users table belongs to another package.
  userId text,
  vendor text not null default '',
  vendorId text not null default ''
);

create index if not exists customersUserId on billing.customers (userId);

create index if not exists customersEmail on billing.customers (email);

create unique index if not exists customersVendor
  on billing.customers (vendor, vendorId)
  where vendorId <> '';

create or replace trigger customersTouchUpdatedAt
  before update on billing.customers
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.subscriptions (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  customerId uuid not null references billing.customers (id),
  priceId uuid references billing.prices (id),

  -- The vendor's word for the state, such as active, trialing, past_due or
  -- canceled.
  status text not null default 'active',
  currentPeriodEnd timestamptz,
  canceledAt timestamptz,
  vendor text not null default '',
  vendorId text not null default ''
);

create index if not exists subscriptionsCustomerId on billing.subscriptions (customerId);

create unique index if not exists subscriptionsVendor
  on billing.subscriptions (vendor, vendorId)
  where vendorId <> '';

create or replace trigger subscriptionsTouchUpdatedAt
  before update on billing.subscriptions
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.payments (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  customerId uuid references billing.customers (id),
  subscriptionId uuid references billing.subscriptions (id),
  occurredAt timestamptz not null default now(),

  -- gross is what the buyer paid, tax included. fee is what the vendor kept.
  -- net is what reaches the bank: gross less fee.
  grossCents bigint not null check (grossCents >= 0),
  feeCents bigint not null default 0,
  taxCents bigint not null default 0,
  netCents bigint not null,
  currency text not null default 'usd',
  description text not null default '',
  vendor text not null,
  vendorId text not null,

  -- succeeded, then partially_refunded or refunded once refunds are recorded.
  status text not null default 'succeeded',

  -- One row per vendor record, so recording a payment twice keeps one.
  constraint paymentsVendor unique (vendor, vendorId)
);

create index if not exists paymentsOccurredAt on billing.payments (occurredAt);

create index if not exists paymentsCustomerId on billing.payments (customerId);

create or replace trigger paymentsTouchUpdatedAt
  before update on billing.payments
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.refunds (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  paymentId uuid not null references billing.payments (id),
  occurredAt timestamptz not null default now(),
  amountCents bigint not null check (amountCents >= 0),

  -- The part of the payment's fee the vendor gave back with the refund.
  feeRefundedCents bigint not null default 0,
  vendor text not null,
  vendorId text not null,

  constraint refundsVendor unique (vendor, vendorId)
);

create index if not exists refundsPaymentId on billing.refunds (paymentId);

create or replace trigger refundsTouchUpdatedAt
  before update on billing.refunds
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.payouts (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  occurredAt timestamptz not null default now(),

  -- The day the money is expected in the bank account.
  arrivalOn date,
  amountCents bigint not null,
  currency text not null default 'usd',
  vendor text not null,
  vendorId text not null,
  status text not null default 'paid',

  constraint payoutsVendor unique (vendor, vendorId)
);

create index if not exists payoutsOccurredAt on billing.payouts (occurredAt);

create or replace trigger payoutsTouchUpdatedAt
  before update on billing.payouts
  for each row execute function billing.touchUpdatedAt();

-- One row per vendor event that was handled, such as a webhook delivery, so
-- an event delivered twice is handled once.
create table if not exists billing.events (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  vendor text not null,
  vendorId text not null,
  kind text not null default '',

  constraint eventsVendor unique (vendor, vendorId)
);

create or replace trigger eventsTouchUpdatedAt
  before update on billing.events
  for each row execute function billing.touchUpdatedAt();
