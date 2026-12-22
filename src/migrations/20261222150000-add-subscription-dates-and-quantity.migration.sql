-- add subscription dates and quantity
--
-- Adds to a subscription when it began, when its trial ends, how many of the
-- price it is for, and when it stopped. Every statement can run twice.

-- When the subscription began, which is the start of the trial when it has
-- one. Null for a row written before this column existed.
alter table billing.subscriptions
  add column if not exists startedAt timestamptz;

-- When the trial ends or ended. Null for a subscription with no trial.
alter table billing.subscriptions
  add column if not exists trialEnd timestamptz;

-- How many of the price the subscription is for. Two licenses is 2.
alter table billing.subscriptions
  add column if not exists quantity integer not null default 1;

-- When it stopped being a subscription. canceledAt is the day the
-- cancellation was requested, so a subscription canceled at the end of its
-- period has canceledAt set and endedAt later.
alter table billing.subscriptions
  add column if not exists endedAt timestamptz;
