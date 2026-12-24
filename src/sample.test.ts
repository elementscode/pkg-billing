import { ForbiddenError, test, equal } from "@elements/app";
import { configure } from "./configure";
import {
  Payment,
  PaymentState,
  Payout,
  PayoutStatus,
  PlanChange,
  PriceInterval,
  Refund,
  Subscription,
  SubscriptionStatus,
  TEST_VENDOR,
  planChoices,
  recurringCents,
} from "./models";
import { sample, samplePlan } from "./sample";
import {
  currentPlan,
  findPrice,
  listCustomers,
  listPayments,
  listPayouts,
  listPlans,
  listProducts,
  listRefunds,
  listSubscriptionChanges,
  listSubscriptions,
  monthlyRecurringRevenue,
  upsertPrice,
  upsertProduct,
} from "./services";

const TODAY = "2026-11-15";
const END = new Date("2026-11-16T00:00:00Z").getTime();

const U1 = "019b0000-0000-7000-8000-0000000000b1";
const U2 = "019b0000-0000-7000-8000-0000000000b2";

/* What the hooks were called with, in order. */
let paid: Payment[] = [];
let refunded: Refund[] = [];
let payouts: Payout[] = [];
let changed: Subscription[] = [];
let plans: PlanChange[] = [];

function start(): void {
  paid = [];
  refunded = [];
  payouts = [];
  changed = [];
  plans = [];

  configure({}, {
    onPaid: (payment) => { paid.push(payment); },
    onRefunded: (refund) => { refunded.push(refund); },
    onPayout: (payout) => { payouts.push(payout); },
    onSubscriptionChanged: (subscription) => { changed.push(subscription); },
    onPlanChanged: (change) => { plans.push(change); },
  });
}

/** The sample's subscriptions. */
function sampled() {
  return listSubscriptions().filter((each) => each.vendor === TEST_VENDOR);
}

/** How many of the sample's subscriptions have a status. */
function withStatus(status: SubscriptionStatus): number {
  return sampled().filter((each) => each.status === status).length;
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("billing's sample data", () => {
  test("the defaults write 22 customers over 8 months, with every status the pages show", async () => {
    start();

    const counts = await sample({ today: TODAY });

    equal(counts.products, 3);
    equal(counts.prices, 6);
    equal(counts.customers, 22);
    equal(counts.subscriptions, 22);
    equal(counts.refunds, 3);
    equal(counts.payments > 60, true);
    equal(counts.payouts > 20, true);

    equal(listProducts().length, 3);
    equal(listCustomers().length, 22);
    equal(sampled().length, 22);
    equal(listPayments().length, counts.payments);
    equal(listRefunds().length, 3);
    equal(listPayouts().length, counts.payouts);

    // No two customers have the same name.
    equal(new Set(listCustomers().map((customer) => customer.name)).size, 22);

    equal(withStatus(SubscriptionStatus.Trialing), 4);
    equal(withStatus(SubscriptionStatus.PastDue), 1);
    equal(withStatus(SubscriptionStatus.Canceled) >= 2, true);
    equal(withStatus(SubscriptionStatus.Active) >= 12, true);

    // One customer has asked to cancel and still has their plan.
    const leaving = sampled().filter((each) => {
      return each.status === SubscriptionStatus.Active && each.canceledAt !== null && (each.endedAt?.getTime() ?? 0) > END;
    });

    equal(leaving.length, 1);

    const states = listPayments().map((payment) => payment.state);

    equal(states.filter((state) => state === PaymentState.PartiallyRefunded).length, 2);
    equal(states.filter((state) => state === PaymentState.Refunded).length, 1);

    const sent = listPayouts().map((payout) => payout.status);

    equal(sent.filter((status) => status === PayoutStatus.InTransit).length, 1);
    equal(sent.filter((status) => status === PayoutStatus.Paid).length, counts.payouts - 1);

    // Both intervals are sold, and amounts vary.
    equal(new Set(sampled().map((each) => each.interval)).size, 2);
    equal(new Set(listPayments().map((payment) => payment.grossCents)).size > 5, true);
  });

  test("every hook is called once for its row, in the order it happened, and nothing is dated after today", async () => {
    start();

    const counts = await sample({ today: TODAY });

    equal(paid.length, counts.payments);
    equal(refunded.length, counts.refunds);
    equal(payouts.length, counts.payouts);
    equal(new Set(paid.map((payment) => payment.id)).size, counts.payments);

    const times = paid.map((payment) => payment.occurredAt.getTime());

    equal(times.every((time, at) => at === 0 || time >= times[at - 1]), true);
    equal(times.every((time) => time < END), true);
    equal(payouts.every((payout) => payout.occurredAt.getTime() < END), true);

    // A payout is what its week took in: all of them come to what was paid
    // less what was refunded, up to the newest payout.
    const lastPayoutAt = Math.max(...payouts.map((payout) => payout.occurredAt.getTime()));
    const taken = paid.filter((payment) => payment.occurredAt.getTime() < lastPayoutAt);
    const back = refunded.filter((refund) => refund.occurredAt.getTime() < lastPayoutAt);
    const takenCents = taken.reduce((sum, payment) => sum + payment.grossCents, 0);
    const backCents = back.reduce((sum, refund) => sum + refund.amountCents, 0);

    equal(payouts.reduce((sum, payout) => sum + payout.amountCents, 0), takenCents - backCents);
  });

  test("every subscription's history agrees with the subscription, and recurring revenue with the history", async () => {
    start();

    await sample({ today: TODAY });

    let historyRows = 0;

    for (const subscription of sampled()) {
      const history = listSubscriptionChanges({ subscriptionId: subscription.id });
      const last = history[history.length - 1];
      const times = history.map((row) => row.occurredAt.getTime());

      historyRows += history.length;

      equal(history[0].occurredAt.getTime(), subscription.startedAt.getTime());
      equal(times.every((time, at) => at === 0 || time >= times[at - 1]), true);
      equal(last.status, subscription.status);
      equal(last.quantity, subscription.quantity);
      equal(last.amountCents, findPrice(subscription.priceId ?? "").amountCents);
      equal(last.interval, subscription.interval);
    }

    // The hook that a metrics package listens to was called for every row of the history.
    equal(changed.length >= historyRows, true);
    equal(new Set(changed.map((subscription) => subscription.id)).size, 22);

    const revenue = monthlyRecurringRevenue();
    const paying = sampled().filter((each) => recurringCents(each) > 0);

    equal(revenue.monthlyCents, paying.reduce((sum, each) => sum + recurringCents(each), 0));
    equal(revenue.subscriptions, paying.length);
    equal(revenue.trials, 4);
    equal(revenue.monthlyCents > 0, true);
  });

  test("a second run writes nothing", async () => {
    start();

    await sample({ today: TODAY });

    const before = { payments: listPayments().length, subscriptions: listSubscriptions().length };

    start();

    equal(await sample({ today: TODAY }), {
      products: 0,
      prices: 0,
      customers: 0,
      subscriptions: 0,
      payments: 0,
      refunds: 0,
      payouts: 0,
    });

    equal(await sample({ customers: 40, months: 12 }), {
      products: 0,
      prices: 0,
      customers: 0,
      subscriptions: 0,
      payments: 0,
      refunds: 0,
      payouts: 0,
    });

    equal(listPayments().length, before.payments);
    equal(listSubscriptions().length, before.subscriptions);
    equal(listCustomers().length, 22);
    equal(paid.length, 0);
    equal(changed.length, 0);
  });

  test("it refuses on a deploy machine and writes nothing", async () => {
    start();

    process.env.ELEMENTS_DEPLOY_MACHINE = "1";

    let refusal: unknown = null;

    try {
      await sample({ today: TODAY });
    } catch (error) {
      refusal = (error as Error).constructor;
    } finally {
      delete process.env.ELEMENTS_DEPLOY_MACHINE;
    }

    equal(refusal, ForbiddenError);
    equal(listCustomers().length, 0);
    equal(listProducts().length, 0);
  });

  test("the same options give the same history", () => {
    upsertPrice({ productId: upsertProduct({ name: "Solo" }).id, amountCents: 1900, interval: PriceInterval.Month });
    upsertPrice({ productId: upsertProduct({ name: "Crew", trialDays: 7 }).id, amountCents: 7900, interval: PriceInterval.Month });

    const choices = planChoices(listPlans());
    const one = JSON.stringify(samplePlan(choices, 22, 8, TODAY));
    const two = JSON.stringify(samplePlan(choices, 22, 8, TODAY));

    equal(one, two);
    equal(one === JSON.stringify(samplePlan(choices, 22, 8, "2026-11-16")), false);
  });

  test("an app that sells plans keeps its catalog, and the users it names are the first customers", async () => {
    const solo = upsertProduct({ name: "Solo" });

    upsertPrice({ productId: solo.id, amountCents: 1900, interval: PriceInterval.Month });

    start();

    const counts = await sample({ customers: 6, months: 3, today: TODAY, users: [U1, U2] });

    equal(counts.products, 0);
    equal(counts.prices, 0);
    equal(counts.customers, 6);
    equal(listProducts().length, 1);
    equal(sampled().every((each) => each.productName === "Solo"), true);

    const plan = await currentPlan(U1);

    equal(plan?.productName, "Solo");
    equal(plan?.vendor, TEST_VENDOR);
    equal((await currentPlan(U2)) !== null, true);
    equal(listCustomers().filter((customer) => customer.userId !== null).length, 2);

    // Each user's plan was reported as it started.
    equal(plans.filter((change) => change.previous === null).map((change) => change.userId).sort(), [U1, U2]);

    // A second sample for a user who has a customer adds nothing.
    equal((await sample({ users: [U1] })).customers, 0);
  });
});
