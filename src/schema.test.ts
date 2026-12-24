import { db, test, equal } from "@elements/app";
import { PayoutStatus, PriceInterval, SubscriptionStatus } from "./models";

/*
 * Each column that holds one of a list of values: the column, its check
 * constraint under the name Postgres stores, which is the migration's name
 * in snake_case, and the TypeScript enum that is the list.
 */
const VALUE_COLUMNS = [
  {
    column: "billing.prices.interval",
    constraint: "prices_interval_check",
    values: Object.values(PriceInterval) as string[],
  },
  {
    column: "billing.subscriptions.status",
    constraint: "subscriptions_status_check",
    values: Object.values(SubscriptionStatus) as string[],
  },
  {
    column: "billing.subscriptionChanges.status",
    constraint: "subscription_changes_status_check",
    values: Object.values(SubscriptionStatus) as string[],
  },
  {
    column: "billing.subscriptionChanges.interval",
    constraint: "subscription_changes_interval_check",
    values: Object.values(PriceInterval) as string[],
  },
  {
    column: "billing.payouts.status",
    constraint: "payouts_status_check",
    values: Object.values(PayoutStatus) as string[],
  },
];

/*
 * The values each check constraint of the package's tables allows, by the
 * constraint's stored name, in the order the migration lists them. The
 * tables are named in the query, because Elements converts a name written
 * in the SQL and passes a ${} value as it is.
 */
function allowedValues(): Record<string, string[]> {
  const rows = db.query<{ name: string; definition: string }>`
    select
      held.conname as name,
      pg_get_constraintdef(held.oid) as definition
    from pg_constraint as held
    where
      held.contype = 'c'
      and held.conrelid in (
        'billing.prices'::regclass,
        'billing.subscriptions'::regclass,
        'billing.subscriptionChanges'::regclass,
        'billing.payouts'::regclass
      )
  `.all();

  const allowed: Record<string, string[]> = {};

  for (const row of rows) {
    allowed[row.name] = [...row.definition.matchAll(/'((?:[^']|'')*)'::text/g)].map((found) => found[1]);
  }

  return allowed;
}

test("billing schema", () => {
  test("each check constraint allows exactly the values of its TypeScript enum", () => {
    const constraints = allowedValues();

    for (const each of VALUE_COLUMNS) {
      const allowed = constraints[each.constraint] ?? [];
      const where = `${each.column} (${each.constraint})`;

      for (const value of each.values) {
        equal(allowed.includes(value), true, `${where} does not allow "${value}", a value of the enum`);
      }

      for (const value of allowed) {
        equal(each.values.includes(value), true, `${where} allows "${value}", which the enum does not have`);
      }

      equal(allowed, each.values, `${where} lists its values in another order than the enum`);
    }
  });
});
