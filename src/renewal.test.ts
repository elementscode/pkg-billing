import { test, equal } from "@elements/app";
import { configure } from "./configure";
import { RenewTestSubscriptionsJob } from "./jobs/renew-test-subscriptions";
import { Payment, PlanChange, PriceInterval, Subscription, SubscriptionStatus, TEST_VENDOR } from "./models";
import { renewTestSubscriptions } from "./renewal";
import {
  cancelSubscriptionRecord,
  currentPlan,
  findSubscription,
  listSubscriptionChanges,
  resumeSubscriptionRecord,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";
import { recordTestCheckout } from "./test-checkout";

/*
 * The clock is moved by the argument: recordTestCheckout and
 * renewTestSubscriptions both take the moment they run at, so a test pays
 * at one moment and renews at a later one without waiting.
 */

const U1 = "019b0000-0000-7000-8000-0000000000e1";
const U2 = "019b0000-0000-7000-8000-0000000000e2";

const DAY = 24 * 60 * 60 * 1000;

/* What the hooks were called with, in order. */
let paid: Payment[] = [];
let plans: PlanChange[] = [];

function start(): void {
  paid = [];
  plans = [];

  configure({}, {
    authorize: () => true,
    onPaid: (payment) => { paid.push(payment); },
    onPlanChanged: (change) => { plans.push(change); },
  });
}

/** A product with a monthly price of $50.00 and a yearly price of $500.00. */
function prices(): { month: string; year: string } {
  const team = upsertProduct({ name: "Team" });

  return {
    month: upsertPrice({ productId: team.id, amountCents: 5000, interval: PriceInterval.Month }).id,
    year: upsertPrice({ productId: team.id, amountCents: 50000, interval: PriceInterval.Year }).id,
  };
}

/** A test subscription of a user that was paid for at a moment. */
async function subscribed(userId: string, priceId: string, at: Date, quantity = 1): Promise<Subscription> {
  return (await recordTestCheckout({ userId, email: null, priceId, quantity }, at)).record;
}

function at(time: string): Date {
  return new Date(time);
}

/** The days the payments recorded so far occurred on, in order. */
function paidOn(): string[] {
  return paid.map((payment) => payment.occurredAt.toISOString().slice(0, 10));
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("the renewal of test subscriptions", () => {
  test("a subscription is paid for again when its period ends, once, and not before", async () => {
    const price = prices();

    start();

    const subscription = await subscribed(U1, price.month, at("2026-01-31T10:00:00Z"), 2);

    equal(subscription.currentPeriodEndsAt?.toISOString(), "2026-02-28T10:00:00.000Z");
    equal(await renewTestSubscriptions(at("2026-02-28T09:59:59Z")), { renewed: 0, converted: 0, ended: 0 });
    equal(paid.length, 1);

    equal(await renewTestSubscriptions(at("2026-02-28T10:00:00Z")), { renewed: 1, converted: 0, ended: 0 });

    const renewed = findSubscription(subscription.id);

    // The plan began on the 31st, so after a short month it renews on the 31st again.
    equal(renewed.currentPeriodEndsAt?.toISOString(), "2026-03-31T10:00:00.000Z");
    equal(renewed.status, SubscriptionStatus.Active);
    equal(paid.length, 2);
    equal(paid[1].vendor, TEST_VENDOR);
    equal(paid[1].subscriptionId, subscription.id);
    equal(paid[1].grossCents, 10000);
    equal(paid[1].occurredAt.toISOString(), "2026-02-28T10:00:00.000Z");

    // The status, price and quantity are what they were, so the history has no new row.
    equal(listSubscriptionChanges({ subscriptionId: subscription.id }).length, 1);

    // The same moment again, and a later one inside the new period, change nothing.
    equal(await renewTestSubscriptions(at("2026-02-28T10:00:00Z")), { renewed: 0, converted: 0, ended: 0 });
    equal(await renewTestSubscriptions(at("2026-03-15T00:00:00Z")), { renewed: 0, converted: 0, ended: 0 });
    equal(paid.length, 2);
  });

  test("a subscription that missed several periods is paid for each of them", async () => {
    const price = prices();

    start();

    const subscription = await subscribed(U1, price.month, at("2026-01-15T00:00:00Z"));

    equal(await renewTestSubscriptions(at("2026-04-20T00:00:00Z")), { renewed: 3, converted: 0, ended: 0 });
    equal(paidOn(), ["2026-01-15", "2026-02-15", "2026-03-15", "2026-04-15"]);
    equal(findSubscription(subscription.id).currentPeriodEndsAt?.toISOString(), "2026-05-15T00:00:00.000Z");
  });

  test("a yearly subscription is paid for a year later", async () => {
    const price = prices();

    start();

    const subscription = await subscribed(U1, price.year, at("2026-03-01T00:00:00Z"));

    equal((await renewTestSubscriptions(at("2027-02-28T00:00:00Z"))).renewed, 0);
    equal((await renewTestSubscriptions(at("2027-03-01T00:00:00Z"))).renewed, 1);
    equal(paid[1].grossCents, 50000);
    equal(findSubscription(subscription.id).currentPeriodEndsAt?.toISOString(), "2028-03-01T00:00:00.000Z");
  });

  test("a subscription canceled at its period's end ends then, is not paid for, and the plan is reported gone", async () => {
    const price = prices();

    start();

    const now = new Date();
    const subscription = await subscribed(U1, price.month, now);
    const endsAt = subscription.currentPeriodEndsAt as Date;

    await cancelSubscriptionRecord(subscription.id, { at: "periodEnd" });

    start();

    equal(await renewTestSubscriptions(new Date(endsAt.getTime() - DAY)), { renewed: 0, converted: 0, ended: 0 });
    equal(await renewTestSubscriptions(endsAt), { renewed: 0, converted: 0, ended: 1 });

    const ended = findSubscription(subscription.id);

    equal(ended.status, SubscriptionStatus.Canceled);
    equal(ended.endedAt?.getTime(), endsAt.getTime());
    equal(paid.length, 0);
    equal(await currentPlan(U1), null);

    equal(plans.length, 1);
    equal(plans[0].previous?.subscriptionId, subscription.id);
    equal(plans[0].current, null);

    const history = listSubscriptionChanges({ subscriptionId: subscription.id });

    equal(history.map((row) => row.status), [SubscriptionStatus.Active, SubscriptionStatus.Canceled]);
    equal(history[1].occurredAt.getTime(), endsAt.getTime());

    equal(await renewTestSubscriptions(new Date(endsAt.getTime() + 40 * DAY)), { renewed: 0, converted: 0, ended: 0 });
  });

  test("a cancel that was undone renews again", async () => {
    const price = prices();

    start();

    const subscription = await subscribed(U1, price.month, new Date());
    const endsAt = subscription.currentPeriodEndsAt as Date;

    await cancelSubscriptionRecord(subscription.id, { at: "periodEnd" });
    await resumeSubscriptionRecord(subscription.id);

    equal(await renewTestSubscriptions(endsAt), { renewed: 1, converted: 0, ended: 0 });
    equal(findSubscription(subscription.id).status, SubscriptionStatus.Active);
    equal(paid.length, 2);
  });

  test("a trial becomes paid at its end", async () => {
    const price = prices();
    const ada = upsertCustomer({ userId: U1 });
    const startedAt = at("2026-05-01T00:00:00Z");
    const trialEndsAt = at("2026-05-15T00:00:00Z");

    start();

    const trial = await upsertSubscription({
      customerId: ada.id,
      priceId: price.month,
      status: SubscriptionStatus.Trialing,
      startedAt,
      trialEndsAt,
      currentPeriodEndsAt: trialEndsAt,
      vendor: TEST_VENDOR,
      vendorId: "test_trial_1",
    });

    equal(await renewTestSubscriptions(at("2026-05-14T23:59:59Z")), { renewed: 0, converted: 0, ended: 0 });
    equal(paid.length, 0);

    equal(await renewTestSubscriptions(trialEndsAt), { renewed: 0, converted: 1, ended: 0 });

    const converted = findSubscription(trial.id);

    equal(converted.status, SubscriptionStatus.Active);
    equal(converted.currentPeriodEndsAt?.toISOString(), "2026-06-15T00:00:00.000Z");
    equal(paid.length, 1);
    equal(paid[0].grossCents, 5000);
    equal(paid[0].occurredAt.getTime(), trialEndsAt.getTime());

    const history = listSubscriptionChanges({ subscriptionId: trial.id });

    equal(history.map((row) => row.status), [SubscriptionStatus.Trialing, SubscriptionStatus.Active]);
    equal(history[1].occurredAt.getTime(), trialEndsAt.getTime());

    // From then on it renews on the day its first paid period began.
    equal(await renewTestSubscriptions(at("2026-06-15T00:00:00Z")), { renewed: 1, converted: 0, ended: 0 });
    equal(paidOn(), ["2026-05-15", "2026-06-15"]);
  });

  test("a subscription a vendor bills, and one the app made itself, are never renewed here", async () => {
    const price = prices();
    const ada = upsertCustomer({ userId: U1 });
    const bob = upsertCustomer({ userId: U2 });
    const periodEndsAt = at("2026-02-01T00:00:00Z");

    start();

    const billed = await upsertSubscription({
      customerId: ada.id,
      priceId: price.month,
      status: SubscriptionStatus.Active,
      startedAt: at("2026-01-01T00:00:00Z"),
      currentPeriodEndsAt: periodEndsAt,
      vendor: "testpay",
      vendorId: "sub_renew_1",
    });

    const own = await upsertSubscription({
      customerId: bob.id,
      priceId: price.month,
      status: SubscriptionStatus.Active,
      startedAt: at("2026-01-01T00:00:00Z"),
      currentPeriodEndsAt: periodEndsAt,
    });

    equal(await renewTestSubscriptions(at("2026-06-01T00:00:00Z")), { renewed: 0, converted: 0, ended: 0 });
    equal(findSubscription(billed.id), billed);
    equal(findSubscription(own.id), own);
    equal(paid.length, 0);
  });

  test("with a checkout hook, and on a deploy machine, nothing is renewed", async () => {
    const price = prices();

    start();

    const subscription = await subscribed(U1, price.month, at("2026-01-15T00:00:00Z"));
    const later = at("2026-03-01T00:00:00Z");

    configure({}, { checkout: () => "https://pay.example/session" });

    equal(await renewTestSubscriptions(later), { renewed: 0, converted: 0, ended: 0 });

    start();

    process.env.ELEMENTS_DEPLOY_MACHINE = "1";

    try {
      equal(await renewTestSubscriptions(later), { renewed: 0, converted: 0, ended: 0 });
    } finally {
      delete process.env.ELEMENTS_DEPLOY_MACHINE;
    }

    equal(findSubscription(subscription.id), subscription);
    equal(paid.length, 0);

    // The job runs the same function at the present moment.
    await new RenewTestSubscriptionsJob().run();

    equal(paid.length > 0, true);
  });
});
