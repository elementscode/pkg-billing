-- create billing
--
-- What a business sells and what it was paid, in its own schema and with no
-- payment vendor named in it. A vendor package such as @elements/billing-stripe
-- fills these tables through the functions billing exports. vendor is the
-- vendor's name, such as 'stripe', and vendorId is the record's id there. A
-- row the app made itself has both null. Money is whole cents.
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

-- Whether a product is bought once or is a subscription is not stored: a
-- product is recurring when one of its prices has an interval.
create table if not exists billing.products (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  name text not null check (name <> ''),

  -- What a pricing page says under the name. null when nothing was written.
  description text check (description <> ''),
  active boolean not null default true,

  -- How many days a new subscription to the product is tried before its
  -- first payment. null for a product with no trial.
  trialDays integer check (trialDays > 0),
  vendor text check (vendor <> ''),
  vendorId text check (vendorId <> ''),

  -- A row has both a vendor and its id there, or neither.
  constraint productsVendorPair check ((vendor is null) = (vendorId is null))
);

create unique index if not exists productsVendor
  on billing.products (vendor, vendorId)
  where vendorId is not null;

create index if not exists productsName on billing.products (name);

create or replace trigger productsTouchUpdatedAt
  before update on billing.products
  for each row execute function billing.touchUpdatedAt();

-- The bullet list a pricing page shows for a product, one row per line.
-- position orders the lines, the lowest first.
create table if not exists billing.productFeatures (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  productId uuid not null references billing.products (id) on delete cascade,
  position integer not null check (position >= 0),
  text text not null check (text <> ''),

  constraint productFeaturesPosition unique (productId, position)
);

create or replace trigger productFeaturesTouchUpdatedAt
  before update on billing.productFeatures
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.prices (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  productId uuid not null references billing.products (id) on delete restrict,

  -- bigint, because an integer of cents stops at about $21 million.
  amountCents bigint not null check (amountCents >= 0),

  -- The ISO 4217 code in capitals, such as USD.
  currency text not null default 'USD' check (currency = upper(currency) and length(currency) = 3),

  -- null for a price paid once, else how often it is charged. The list is
  -- the values of PriceInterval in src/models.ts.
  interval text constraint pricesIntervalCheck check (interval in ('month', 'year')),
  active boolean not null default true,
  vendor text check (vendor <> ''),
  vendorId text check (vendorId <> ''),

  constraint pricesVendorPair check ((vendor is null) = (vendorId is null))
);

create index if not exists pricesProductId on billing.prices (productId);

create unique index if not exists pricesVendor
  on billing.prices (vendor, vendorId)
  where vendorId is not null;

create or replace trigger pricesTouchUpdatedAt
  before update on billing.prices
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.customers (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),

  -- null when the vendor gave none. A customer can have neither.
  email text check (email <> ''),
  name text check (name <> ''),

  -- The id of the app's user this customer is, such as identity.users.id.
  -- The app fills it. It has no foreign key, because the users table
  -- belongs to another package. null for a customer matched to no user.
  userId uuid,
  vendor text check (vendor <> ''),
  vendorId text check (vendorId <> ''),

  constraint customersVendorPair check ((vendor is null) = (vendorId is null))
);

-- One user is one customer.
create unique index if not exists customersUserId
  on billing.customers (userId)
  where userId is not null;

create unique index if not exists customersVendor
  on billing.customers (vendor, vendorId)
  where vendorId is not null;

create or replace trigger customersTouchUpdatedAt
  before update on billing.customers
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.subscriptions (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  customerId uuid not null references billing.customers (id) on delete restrict,
  priceId uuid references billing.prices (id) on delete restrict,

  -- The states of a subscription, in billing's own words. A vendor package
  -- maps its vendor's word to one of these. The list is the values of
  -- SubscriptionStatus in src/models.ts.
  --
  --   incomplete  it was started and its first payment has not gone through
  --   trialing    it is in its trial and pays nothing yet
  --   active      it is paid
  --   pastDue     its latest payment failed and the vendor is trying again
  --   unpaid      the vendor stopped trying, and it is still open
  --   paused      it is on hold and nothing is charged
  --   canceled    it is over
  status text not null default 'active' constraint subscriptionsStatusCheck check (
    status in ('incomplete', 'trialing', 'active', 'pastDue', 'unpaid', 'paused', 'canceled')
  ),

  -- When the subscription began, which is the start of the trial when it
  -- has one.
  startedAt timestamptz not null default now(),

  -- When the trial ends or ended. null for a subscription with no trial.
  trialEndsAt timestamptz,

  -- When the period that is paid for ends.
  currentPeriodEndsAt timestamptz,

  -- When the cancellation was asked for. A subscription canceled at the end
  -- of its period has canceledAt set and endedAt later.
  canceledAt timestamptz,

  -- When it stopped being a subscription. null while it runs.
  endedAt timestamptz check (endedAt >= startedAt),

  -- How many of the price the subscription is for. Two licenses is 2.
  quantity integer not null default 1 check (quantity >= 0),
  vendor text check (vendor <> ''),
  vendorId text check (vendorId <> ''),

  constraint subscriptionsVendorPair check ((vendor is null) = (vendorId is null)),

  -- What a payment's foreign key points at, so a payment of a subscription
  -- cannot name another customer.
  constraint subscriptionsIdCustomer unique (id, customerId)
);

create index if not exists subscriptionsCustomerId on billing.subscriptions (customerId);

create index if not exists subscriptionsPriceId on billing.subscriptions (priceId);

create index if not exists subscriptionsStatus on billing.subscriptions (status);

create unique index if not exists subscriptionsVendor
  on billing.subscriptions (vendor, vendorId)
  where vendorId is not null;

create or replace trigger subscriptionsTouchUpdatedAt
  before update on billing.subscriptions
  for each row execute function billing.touchUpdatedAt();

-- The history of a subscription: one row when it is added, and one each
-- time its status, price, interval, currency or quantity changes. A row
-- says what was true from occurredAt until the next row of the same
-- subscription. This is history and not a derived value: the subscription's
-- own row holds only what is true now, so what a subscription cost in a past
-- month can be read from nowhere else. A row is never changed.
create table if not exists billing.subscriptionChanges (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  subscriptionId uuid not null references billing.subscriptions (id) on delete cascade,

  -- When the change took effect. For the first row it is the subscription's
  -- startedAt.
  occurredAt timestamptz not null default now(),

  -- The subscription's status from occurredAt on. The list is the values of
  -- SubscriptionStatus in src/models.ts.
  status text not null constraint subscriptionChangesStatusCheck check (
    status in ('incomplete', 'trialing', 'active', 'pastDue', 'unpaid', 'paused', 'canceled')
  ),

  -- The price of one, each interval, as it was at occurredAt. History, not
  -- a copy to keep in step: it stays as it was when the price row or the
  -- subscription's priceId changes later. All three are null for a
  -- subscription with no price.
  amountCents bigint check (amountCents >= 0),
  interval text constraint subscriptionChangesIntervalCheck check (interval in ('month', 'year')),
  currency text check (currency = upper(currency) and length(currency) = 3),
  quantity integer not null check (quantity >= 0)
);

create index if not exists subscriptionChangesSubscriptionId
  on billing.subscriptionChanges (subscriptionId, occurredAt, id);

create index if not exists subscriptionChangesOccurredAt on billing.subscriptionChanges (occurredAt);

create or replace trigger subscriptionChangesTouchUpdatedAt
  before update on billing.subscriptionChanges
  for each row execute function billing.touchUpdatedAt();

-- A row is a payment that went through. Whether it was refunded since is
-- not stored: it is the sum of the payment's rows in billing.refunds.
create table if not exists billing.payments (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  customerId uuid references billing.customers (id) on delete restrict,
  subscriptionId uuid,
  occurredAt timestamptz not null default now(),

  -- gross is what the buyer paid, tax included. fee is what the vendor kept.
  -- net is what reaches the bank: gross less fee.
  grossCents bigint not null check (grossCents >= 0),
  feeCents bigint not null default 0 check (feeCents >= 0),
  taxCents bigint not null default 0 check (taxCents >= 0),
  netCents bigint generated always as (grossCents - feeCents) stored,
  currency text not null default 'USD' check (currency = upper(currency) and length(currency) = 3),

  -- What the payment was for. Null when the vendor gave no text.
  description text check (description <> ''),
  vendor text not null check (vendor <> ''),
  vendorId text not null check (vendorId <> ''),

  -- One row per vendor record, so recording a payment twice keeps one.
  constraint paymentsVendor unique (vendor, vendorId),

  -- A payment of a subscription is by that subscription's customer.
  constraint paymentsSubscriptionHasCustomer check (subscriptionId is null or customerId is not null),

  constraint paymentsSubscriptionCustomer
    foreign key (subscriptionId, customerId)
    references billing.subscriptions (id, customerId)
    on delete restrict
);

create index if not exists paymentsOccurredAt on billing.payments (occurredAt);

create index if not exists paymentsCustomerId on billing.payments (customerId);

create index if not exists paymentsSubscriptionId on billing.payments (subscriptionId, customerId);

create or replace trigger paymentsTouchUpdatedAt
  before update on billing.payments
  for each row execute function billing.touchUpdatedAt();

create table if not exists billing.refunds (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  paymentId uuid not null references billing.payments (id) on delete restrict,
  occurredAt timestamptz not null default now(),
  amountCents bigint not null check (amountCents > 0),

  -- The part of the payment's fee the vendor gave back with the refund.
  feeRefundedCents bigint not null default 0 check (feeRefundedCents >= 0),
  vendor text not null check (vendor <> ''),
  vendorId text not null check (vendorId <> ''),

  constraint refundsVendor unique (vendor, vendorId)
);

create index if not exists refundsPaymentId on billing.refunds (paymentId);

create index if not exists refundsOccurredAt on billing.refunds (occurredAt);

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

  -- Below zero when the vendor took money back from the bank account.
  amountCents bigint not null,
  currency text not null default 'USD' check (currency = upper(currency) and length(currency) = 3),

  -- The states of a payout to the bank. The list is the values of
  -- PayoutStatus in src/models.ts.
  --
  --   pending    the vendor has made it and has not sent it
  --   inTransit  it was sent and has not arrived
  --   paid       it arrived
  --   canceled   it was called off before it was sent
  --   failed     the bank refused it
  status text not null default 'paid' constraint payoutsStatusCheck check (
    status in ('pending', 'inTransit', 'paid', 'canceled', 'failed')
  ),
  vendor text not null check (vendor <> ''),
  vendorId text not null check (vendorId <> ''),

  constraint payoutsVendor unique (vendor, vendorId)
);

create index if not exists payoutsOccurredAt on billing.payouts (occurredAt);

create or replace trigger payoutsTouchUpdatedAt
  before update on billing.payouts
  for each row execute function billing.touchUpdatedAt();

-- One row per vendor event that was handled, such as a webhook delivery, so
-- an event delivered twice is handled once. kind is the vendor's own name
-- for the event, such as charge.succeeded. A vendor adds names, so it is
-- text.
create table if not exists billing.events (
  id uuid primary key default uuidGenerateV7(),
  createdAt timestamptz not null default now(),
  updatedAt timestamptz not null default now(),
  vendor text not null check (vendor <> ''),
  vendorId text not null check (vendorId <> ''),
  kind text not null check (kind <> ''),

  constraint eventsVendor unique (vendor, vendorId)
);

create or replace trigger eventsTouchUpdatedAt
  before update on billing.events
  for each row execute function billing.touchUpdatedAt();
