import { test, equal, db } from "@elements/app";
import { configure } from "./configure";
import { PlanChange, PriceInterval, SubscriptionStatus } from "./models";
import {
  currentPlan,
  customerFor,
  findProduct,
  listPlans,
  listProducts,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";

/* The ids of two of the app's users. A customer's userId is a uuid. */
const U1 = "019b0000-0000-7000-8000-0000000000a1";
const U2 = "019b0000-0000-7000-8000-0000000000a2";

const TRIAL_ENDS = new Date("2027-01-06T00:00:00Z");
const PERIOD_ENDS = new Date("2027-02-06T00:00:00Z");

/** The message of what the call throws, or "" when it throws nothing. */
async function thrown(call: () => unknown): Promise<string> {
  try {
    await call();
  } catch (error) {
    return (error as Error).message;
  }

  return "";
}

/** A product with a monthly and a yearly price. */
function teamPlan() {
  const product = upsertProduct({ name: "Team" });
  const monthly = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
  const yearly = upsertPrice({ productId: product.id, amountCents: 48000, interval: PriceInterval.Year });

  return { product, monthly, yearly };
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("plans", () => {
  test("currentPlan is null for a user with no customer and for a customer with no subscription", async () => {
    configure();

    equal(await currentPlan(U1), null);
    equal(customerFor(U1), null);

    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });

    equal(customerFor(U1)?.id, ada.id);
    equal(await currentPlan(U1), null);
  });

  test("currentPlan is the running subscription with its price and product", async () => {
    configure();

    const { product, monthly } = teamPlan();
    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });

    const subscription = await upsertSubscription({
      customerId: ada.id,
      priceId: monthly.id,
      status: SubscriptionStatus.Trialing,
      trialEndsAt: TRIAL_ENDS,
      currentPeriodEndsAt: TRIAL_ENDS,
      quantity: 2,
    });

    const plan = await currentPlan(U1);

    equal(plan?.subscriptionId, subscription.id);
    equal(plan?.customerId, ada.id);
    equal(plan?.productId, product.id);
    equal(plan?.productName, "Team");
    equal(plan?.priceId, monthly.id);
    equal(plan?.amountCents, 5000);
    equal(plan?.currency, "USD");
    equal(plan?.interval, PriceInterval.Month);
    equal(plan?.quantity, 2);
    equal(plan?.status, SubscriptionStatus.Trialing);
    equal(plan?.trialEndsAt?.getTime(), TRIAL_ENDS.getTime());
    equal(plan?.currentPeriodEndsAt?.getTime(), TRIAL_ENDS.getTime());
    equal(plan?.canceledAt, null);
    equal(await currentPlan(U2), null);
  });

  test("only a trialing, active or pastDue subscription that has not ended is a plan", async () => {
    configure();

    const { monthly } = teamPlan();
    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });
    const sub = { customerId: ada.id, priceId: monthly.id, vendor: "testpay", vendorId: "sub_1" };

    const running = [SubscriptionStatus.Trialing, SubscriptionStatus.Active, SubscriptionStatus.PastDue];

    for (const status of Object.values(SubscriptionStatus)) {
      await upsertSubscription({ ...sub, status });

      equal((await currentPlan(U1)) !== null, running.includes(status));
    }

    const past = new Date(Date.now() - 60 * 1000);

    await upsertSubscription({
      ...sub,
      status: SubscriptionStatus.Active,
      startedAt: new Date(past.getTime() - 1000),
      endedAt: past,
    });

    equal(await currentPlan(U1), null);
  });

  test("the newest running subscription is the plan when a user has two", async () => {
    configure();

    const { monthly, yearly } = teamPlan();
    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });

    await upsertSubscription({
      customerId: ada.id,
      priceId: monthly.id,
      status: SubscriptionStatus.Active,
      startedAt: new Date("2026-10-01T00:00:00Z"),
    });

    await upsertSubscription({
      customerId: ada.id,
      priceId: yearly.id,
      status: SubscriptionStatus.Active,
      startedAt: new Date("2026-12-01T00:00:00Z"),
    });

    equal((await currentPlan(U1))?.priceId, yearly.id);
  });

  test("onPlanChanged is called when a plan starts, changes price, is canceled, becomes unpaid and ends", async () => {
    const changes: PlanChange[] = [];

    configure({}, { onPlanChanged: (change) => { changes.push(change); } });

    const { monthly, yearly } = teamPlan();
    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });
    const sub = { customerId: ada.id, priceId: monthly.id, vendor: "testpay", vendorId: "sub_1" };

    // Started.
    await upsertSubscription({ ...sub, status: SubscriptionStatus.Active, currentPeriodEndsAt: PERIOD_ENDS });

    equal(changes.length, 1);
    equal(changes[0].userId, U1);
    equal(changes[0].previous, null);
    equal(changes[0].current?.priceId, monthly.id);

    // The same subscription again changes nothing.
    await upsertSubscription({ ...sub, status: SubscriptionStatus.Active, currentPeriodEndsAt: PERIOD_ENDS });

    equal(changes.length, 1);

    // Changed price.
    await upsertSubscription({ ...sub, priceId: yearly.id, status: SubscriptionStatus.Active });

    equal(changes.length, 2);
    equal(changes[1].previous?.priceId, monthly.id);
    equal(changes[1].current?.priceId, yearly.id);
    equal(changes[1].current?.amountCents, 48000);

    // Asked to cancel at the end of the period: the plan still runs.
    const canceledAt = new Date("2026-12-20T00:00:00Z");

    await upsertSubscription({ ...sub, priceId: yearly.id, status: SubscriptionStatus.Active, canceledAt });

    equal(changes.length, 3);
    equal(changes[2].previous?.canceledAt, null);
    equal(changes[2].current?.canceledAt?.getTime(), canceledAt.getTime());

    // Became unpaid: no plan.
    await upsertSubscription({ ...sub, status: SubscriptionStatus.Unpaid });

    equal(changes.length, 4);
    equal(changes[3].previous?.status, SubscriptionStatus.Active);
    equal(changes[3].current, null);

    // Paid again, then ended.
    await upsertSubscription({ ...sub, status: SubscriptionStatus.Active });

    equal(changes.length, 5);
    equal(changes[4].previous, null);

    await upsertSubscription({ ...sub, status: SubscriptionStatus.Canceled, endedAt: new Date() });

    equal(changes.length, 6);
    equal(changes[5].current, null);

    // Canceled again changes nothing: the user had no plan and has none.
    await upsertSubscription({ ...sub, status: SubscriptionStatus.Canceled });

    equal(changes.length, 6);
  });

  test("onPlanChanged is not called for a customer who is no user, and is called when the customer becomes one", async () => {
    const changes: PlanChange[] = [];

    configure({}, { onPlanChanged: (change) => { changes.push(change); } });

    const { monthly } = teamPlan();
    const bob = upsertCustomer({ email: "bob@example.com", vendor: "testpay", vendorId: "cus_bob" });

    await upsertSubscription({ customerId: bob.id, priceId: monthly.id, status: SubscriptionStatus.Active });

    equal(changes.length, 0);

    upsertCustomer({ id: bob.id, userId: U2 });

    equal(changes.length, 1);
    equal(changes[0].userId, U2);
    equal(changes[0].previous, null);
    equal(changes[0].current?.priceId, monthly.id);

    // Saving the customer again with the same user changes nothing.
    upsertCustomer({ id: bob.id, userId: U2, name: "Bob" });

    equal(changes.length, 1);
  });

  test("an onPlanChanged hook that writes is in the subscription's transaction, and one that throws stops the write", async () => {
    const { monthly } = teamPlan();
    const ada = upsertCustomer({ email: "ada@example.com", userId: U1 });

    configure({}, {
      onPlanChanged: async (change) => {
        db.query`
          update billing.customers
          set name = ${change.current ? change.current.productName : "none"}
          where userId = ${change.userId}
        `;
      },
    });

    await upsertSubscription({ customerId: ada.id, priceId: monthly.id, status: SubscriptionStatus.Active });

    equal(customerFor(U1)?.name, "Team");

    configure({}, {
      onPlanChanged: () => {
        throw new Error("delivery failed");
      },
    });

    const message = await thrown(() => upsertSubscription({
      customerId: ada.id,
      priceId: monthly.id,
      status: SubscriptionStatus.Active,
      vendor: "testpay",
      vendorId: "sub_9",
    }));

    equal(message, "delivery failed");
  });

  test("a product keeps its description and its features in order, and a left out field keeps what it has", () => {
    configure();

    const product = upsertProduct({
      name: "Team",
      description: "For a small team.",
      features: ["Five seats", "  ", "Email support"],
    });

    equal(product.description, "For a small team.");
    equal(product.features, ["Five seats", "Email support"]);

    const renamed = upsertProduct({ id: product.id, name: "Team plan" });

    equal(renamed.description, "For a small team.");
    equal(renamed.features, ["Five seats", "Email support"]);

    const changed = upsertProduct({ id: product.id, name: "Team plan", description: "", features: ["Ten seats"] });

    equal(changed.description, null);
    equal(changed.features, ["Ten seats"]);
    equal(findProduct(product.id).features, ["Ten seats"]);

    const plain = upsertProduct({ name: "Solo" });

    equal(plain.description, null);
    equal(plain.features, []);
    equal(listProducts().find((each) => each.id === product.id)?.features, ["Ten seats"]);
  });

  test("a feature with no text is refused", async () => {
    const product = upsertProduct({ name: "Team", features: ["Five seats"] });

    const empty = await thrown(() => db.query`
      insert into billing.productFeatures (
        productId,
        position,
        text
      ) values (
        ${product.id},
        1,
        ''
      )
    `);

    equal(empty.includes("check constraint"), true);
  });

  test("two features at one position are refused", async () => {
    const product = upsertProduct({ name: "Team", features: ["Five seats"] });

    const twice = await thrown(() => db.query`
      insert into billing.productFeatures (
        productId,
        position,
        text
      ) values (
        ${product.id},
        0,
        'Six seats'
      )
    `);

    equal(twice.includes("unique constraint"), true);
  });

  test("listPlans is the active recurring prices of active products, the lowest amount first", () => {
    configure();

    const team = upsertProduct({ name: "Team", description: "For a small team.", features: ["Five seats"] });
    const solo = upsertProduct({ name: "Solo" });
    const retired = upsertProduct({ name: "Retired", active: false });

    const teamMonthly = upsertPrice({ productId: team.id, amountCents: 5000, interval: PriceInterval.Month });
    const soloMonthly = upsertPrice({ productId: solo.id, amountCents: 2000, interval: PriceInterval.Month });

    upsertPrice({ productId: team.id, amountCents: 4000, interval: PriceInterval.Month, active: false });
    upsertPrice({ productId: team.id, amountCents: 9900 });
    upsertPrice({ productId: retired.id, amountCents: 1000, interval: PriceInterval.Month });

    const plans = listPlans();

    equal(plans.map((plan) => plan.priceId), [soloMonthly.id, teamMonthly.id]);

    equal(plans[1], {
      priceId: teamMonthly.id,
      productId: team.id,
      name: "Team",
      description: "For a small team.",
      features: ["Five seats"],
      amountCents: 5000,
      currency: "USD",
      interval: PriceInterval.Month,
      trialDays: null,
    });

    equal(plans[0].description, null);
    equal(plans[0].features, []);
  });
});
