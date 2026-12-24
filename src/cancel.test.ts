import { ForbiddenError, NotFoundError, ValidationError, session, test, equal } from "@elements/app";
import { BillingHooks, BillingOptions, configure as setHooks } from "./configure";
import {
  BillingAction,
  PlanChange,
  PriceInterval,
  Subscription,
  SubscriptionStatus,
  recurringCents,
} from "./models";
import {
  cancelSubscription,
  currentPlan,
  findSubscription,
  listSubscriptionChanges,
  listSubscriptions,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";

/*
 * Sets billing up as an app does and signs a user in, because billing
 * refuses a request with no user before it asks a hook. A test starts with
 * nobody signed in. signed-out.test.ts tests that refusal.
 */
function configure(opts?: BillingOptions, fns?: BillingHooks): void {
  session.login("019b0000-0000-7000-8000-0000000000a1");
  setHooks(opts, fns);
}

/* The id of one of the app's users. A customer's userId is a uuid. */
const U1 = "019b0000-0000-7000-8000-0000000000c1";

/* An id no subscription has. */
const NO_SUCH_ID = "019b0000-0000-7000-8000-0000000000c9";

const DAY = 24 * 60 * 60 * 1000;

/* What the hooks were called with, in order. */
let subscriptions: Subscription[] = [];
let plans: PlanChange[] = [];

/* Allows every action and records each call of the two hooks. */
function allowAndRecord(): void {
  subscriptions = [];
  plans = [];

  configure({}, {
    authorize: () => true,
    onSubscriptionChanged: (subscription) => { subscriptions.push(subscription); },
    onPlanChanged: (change) => { plans.push(change); },
  });
}

/** An active monthly subscription of the user U1, paid until 30 days from now. */
async function subscribed(more: { vendor?: string; vendorId?: string } = {}): Promise<Subscription> {
  configure();

  const product = upsertProduct({ name: "Team" });
  const price = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
  const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });

  const subscription = await upsertSubscription({
    ...more,
    customerId: ada.id,
    priceId: price.id,
    status: SubscriptionStatus.Active,
    currentPeriodEndsAt: new Date(Date.now() + 30 * DAY),
  });

  allowAndRecord();

  return subscription;
}

/** The statuses of the subscription's history, the oldest first. */
function history(subscriptionId: string): SubscriptionStatus[] {
  return listSubscriptionChanges({ subscriptionId }).map((change) => change.status);
}

/** The class of what the call throws, or null when it throws nothing. */
async function thrownClass(call: () => unknown): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return (error as Error).constructor;
  }

  return null;
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("cancelSubscription", () => {
  test("at the period's end the subscription keeps its status and its plan until currentPeriodEndsAt", async () => {
    const subscription = await subscribed();
    const before = Date.now();

    const canceled = await cancelSubscription(subscription.id, { at: "periodEnd" });

    equal(canceled.id, subscription.id);
    equal(canceled.status, SubscriptionStatus.Active);
    equal(canceled.endedAt?.getTime(), subscription.currentPeriodEndsAt?.getTime());
    equal((canceled.canceledAt?.getTime() ?? 0) >= before, true);
    equal((canceled.canceledAt?.getTime() ?? 0) <= Date.now(), true);

    const plan = await currentPlan(U1);

    equal(plan?.subscriptionId, subscription.id);
    equal(plan?.canceledAt?.getTime(), canceled.canceledAt?.getTime());

    // The status, price and quantity are what they were, so the history has no new row.
    equal(history(subscription.id), [SubscriptionStatus.Active]);

    equal(subscriptions.length, 1);
    equal(subscriptions[0].id, subscription.id);
    equal(subscriptions[0].endedAt?.getTime(), subscription.currentPeriodEndsAt?.getTime());

    equal(plans.length, 1);
    equal(plans[0].userId, U1);
    equal(plans[0].previous?.subscriptionId, subscription.id);
    equal(plans[0].previous?.canceledAt, null);
    equal(plans[0].current?.subscriptionId, subscription.id);
    equal(plans[0].current?.canceledAt?.getTime(), canceled.canceledAt?.getTime());
  });

  test("canceled at the period's end, the subscription adds to recurring revenue until that end and nothing after", async () => {
    const subscription = await subscribed();
    const canceled = await cancelSubscription(subscription.id, { at: "periodEnd" });
    const endsAt = canceled.endedAt?.getTime() ?? 0;

    // The row an app hands to a metrics package, with its price.
    const row = listSubscriptions(subscription.customerId).find((each) => each.id === subscription.id);

    equal(row?.status, SubscriptionStatus.Active);
    equal(row?.endedAt?.getTime(), subscription.currentPeriodEndsAt?.getTime());

    if (!row) {
      return;
    }

    // The history has no row for the end, so endedAt is what says when the
    // subscription stops adding to recurring revenue.
    equal(recurringCents(row, new Date(endsAt - DAY)), 5000);
    equal(recurringCents(row, new Date(endsAt)), 0);
    equal(recurringCents(row, new Date(endsAt + DAY)), 0);
  });

  test("at once the subscription is canceled, ends now and is no plan", async () => {
    const subscription = await subscribed();
    const before = Date.now();

    const canceled = await cancelSubscription(subscription.id, { at: "now" });

    equal(canceled.status, SubscriptionStatus.Canceled);
    equal((canceled.endedAt?.getTime() ?? 0) >= before, true);
    equal((canceled.endedAt?.getTime() ?? 0) <= Date.now(), true);
    equal(canceled.canceledAt?.getTime(), canceled.endedAt?.getTime());
    equal(canceled.currentPeriodEndsAt?.getTime(), subscription.currentPeriodEndsAt?.getTime());

    equal(await currentPlan(U1), null);
    equal(history(subscription.id), [SubscriptionStatus.Active, SubscriptionStatus.Canceled]);

    equal(subscriptions.length, 1);
    equal(subscriptions[0].status, SubscriptionStatus.Canceled);

    equal(plans.length, 1);
    equal(plans[0].userId, U1);
    equal(plans[0].previous?.subscriptionId, subscription.id);
    equal(plans[0].previous?.status, SubscriptionStatus.Active);
    equal(plans[0].current, null);
  });

  test("the same cancel a second time writes nothing and calls no hook", async () => {
    const atEnd = await subscribed();
    const first = await cancelSubscription(atEnd.id, { at: "periodEnd" });
    const second = await cancelSubscription(atEnd.id, { at: "periodEnd" });

    equal(second, first);
    equal(findSubscription(atEnd.id), first);
    equal(history(atEnd.id), [SubscriptionStatus.Active]);
    equal(subscriptions.length, 1);
    equal(plans.length, 1);

    const atOnce = await subscribed({ vendor: "testpay", vendorId: "sub_twice" });
    const ended = await cancelSubscription(atOnce.id, { at: "now" });
    const again = await cancelSubscription(atOnce.id, { at: "now" });

    equal(again, ended);
    equal(findSubscription(atOnce.id), ended);
    equal(history(atOnce.id), [SubscriptionStatus.Active, SubscriptionStatus.Canceled]);
    equal(subscriptions.length, 1);
  });

  test("at once ends a subscription that was set to end at its period's end", async () => {
    const subscription = await subscribed();
    const atEnd = await cancelSubscription(subscription.id, { at: "periodEnd" });
    const before = Date.now();

    const canceled = await cancelSubscription(subscription.id, { at: "now" });

    equal(canceled.status, SubscriptionStatus.Canceled);
    equal((canceled.endedAt?.getTime() ?? 0) >= before, true);
    equal((canceled.endedAt?.getTime() ?? 0) <= Date.now(), true);

    // canceledAt stays the moment the cancel was first asked for.
    equal(canceled.canceledAt?.getTime(), atEnd.canceledAt?.getTime());

    equal(await currentPlan(U1), null);
    equal(history(subscription.id), [SubscriptionStatus.Active, SubscriptionStatus.Canceled]);
    equal(subscriptions.length, 2);
    equal(plans.length, 2);
    equal(plans[1].previous?.canceledAt?.getTime(), atEnd.canceledAt?.getTime());
    equal(plans[1].current, null);
  });

  test("a canceled subscription asked to end at its period's end stays as it is", async () => {
    const subscription = await subscribed();
    const canceled = await cancelSubscription(subscription.id, { at: "now" });

    equal(await cancelSubscription(subscription.id, { at: "periodEnd" }), canceled);
    equal(findSubscription(subscription.id), canceled);
    equal(subscriptions.length, 1);
    equal(plans.length, 1);
  });

  test("a subscription whose endedAt has passed keeps that endedAt", async () => {
    const subscription = await subscribed();
    const endedAt = new Date(Date.now() - DAY);

    const ended = await upsertSubscription({
      id: subscription.id,
      customerId: subscription.customerId,
      status: SubscriptionStatus.Active,
      startedAt: new Date(Date.now() - 31 * DAY),
      endedAt,
    });

    allowAndRecord();

    equal(await cancelSubscription(subscription.id, { at: "periodEnd" }), ended);
    equal(subscriptions.length, 0);

    const canceled = await cancelSubscription(subscription.id, { at: "now" });

    equal(canceled.status, SubscriptionStatus.Canceled);
    equal(canceled.endedAt?.getTime(), endedAt.getTime());
    equal(subscriptions.length, 1);

    // The user had no plan before the call and has none after it.
    equal(plans.length, 0);
  });

  test("a vendor's subscription is canceled in billing's record and keeps its vendor and vendorId", async () => {
    const subscription = await subscribed({ vendor: "testpay", vendorId: "sub_1" });
    const canceled = await cancelSubscription(subscription.id, { at: "now" });

    equal(canceled.status, SubscriptionStatus.Canceled);
    equal(canceled.vendor, "testpay");
    equal(canceled.vendorId, "sub_1");
  });

  test("an id no subscription has throws a NotFoundError", async () => {
    allowAndRecord();

    equal(await thrownClass(() => cancelSubscription(NO_SUCH_ID, { at: "now" })), NotFoundError);
    equal(await thrownClass(() => cancelSubscription(NO_SUCH_ID, { at: "periodEnd" })), NotFoundError);
  });

  test("a subscription with no currentPeriodEndsAt is refused at the period's end and ends at once", async () => {
    const subscription = await subscribed();

    const open = await upsertSubscription({
      id: subscription.id,
      customerId: subscription.customerId,
      status: SubscriptionStatus.Active,
      currentPeriodEndsAt: null,
    });

    allowAndRecord();

    equal(await thrownClass(() => cancelSubscription(subscription.id, { at: "periodEnd" })), ValidationError);
    equal(findSubscription(subscription.id), open);
    equal(subscriptions.length, 0);
    equal(plans.length, 0);

    const canceled = await cancelSubscription(subscription.id, { at: "now" });

    equal(canceled.status, SubscriptionStatus.Canceled);
    equal(await currentPlan(U1), null);
  });

  test("an async authorize hook that refuses after a wait stops the cancel, and nothing is written", async () => {
    const subscription = await subscribed();

    configure({}, {
      authorize: async (asked) => {
        await Promise.resolve();

        if (asked === BillingAction.ManageSubscriptions) {
          throw new Error("refused after a wait");
        }

        return true;
      },
      onSubscriptionChanged: (changed) => { subscriptions.push(changed); },
      onPlanChanged: (change) => { plans.push(change); },
    });

    equal(await thrownClass(() => cancelSubscription(subscription.id, { at: "now" })), Error);
    equal(await thrownClass(() => cancelSubscription(subscription.id, { at: "periodEnd" })), Error);
    equal(await thrownClass(() => cancelSubscription(NO_SUCH_ID, { at: "now" })), Error);

    equal(findSubscription(subscription.id), subscription);
    equal(history(subscription.id), [SubscriptionStatus.Active]);
    equal(subscriptions.length, 0);
    equal(plans.length, 0);
    equal((await currentPlan(U1))?.canceledAt, null);
  });

  test("only true from authorize for ManageSubscriptions allows a cancel", async () => {
    const subscription = await subscribed();

    configure();

    equal(await thrownClass(() => cancelSubscription(subscription.id, { at: "now" })), ForbiddenError);

    configure({}, { authorize: async () => false });

    equal(await thrownClass(() => cancelSubscription(subscription.id, { at: "now" })), ForbiddenError);

    configure({}, { authorize: (asked) => asked !== BillingAction.ManageSubscriptions });

    equal(await thrownClass(() => cancelSubscription(subscription.id, { at: "now" })), ForbiddenError);
    equal(findSubscription(subscription.id), subscription);

    // A hook that refuses every other action allows the cancel.
    configure({}, { authorize: async (asked) => asked === BillingAction.ManageSubscriptions });

    equal((await cancelSubscription(subscription.id, { at: "now" })).status, SubscriptionStatus.Canceled);
  });
});
