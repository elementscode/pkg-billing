import {
  AuthError,
  ForbiddenError,
  NotFoundError,
  Request,
  Response,
  ValidationError,
  session,
  test,
  equal,
} from "@elements/app";
import { configure } from "./configure";
import {
  BillingAction,
  BillingRequest,
  CheckoutRequest,
  Payment,
  PlanChange,
  PriceInterval,
  Subscription,
  SubscriptionStatus,
  TEST_VENDOR,
  nextPeriodEnd,
  planChoices,
} from "./models";
import loadMySubscription from "./pages/my-subscription";
import { MySubscription } from "./pages/my-subscription/template";
import loadSubscribe from "./pages/subscribe";
import loadTestCheckout from "./pages/test-checkout";
import {
  cancelSubscription,
  changeSubscriptionPlan,
  currentPlan,
  customerFor,
  findSubscription,
  listCustomerActivity,
  listPlans,
  listSubscriptionChanges,
  listSubscriptions,
  recordPayment,
  resumeSubscription,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";
import {
  cancelOwnSubscription,
  manageAtVendor,
  payTestCheckout,
  resumeOwnSubscription,
  startCheckout,
  switchPlan,
} from "./subscribe";
import { NoPaymentProviderError, recordTestCheckout, testCheckoutOpen } from "./test-checkout";

const RES = {} as Response;

/* The ids of two of the app's users. */
const U1 = "019b0000-0000-7000-8000-0000000000d1";
const U2 = "019b0000-0000-7000-8000-0000000000d2";

/* A user of the company, who is not a customer. */
const STAFF = "019b0000-0000-7000-8000-0000000000a1";

const DAY = 24 * 60 * 60 * 1000;

/* What the hooks were called with, in order. */
let paid: Payment[] = [];
let changed: Subscription[] = [];
let plans: PlanChange[] = [];
let asked: { action: BillingAction; about: BillingRequest }[] = [];

/* Who is signed in, as the app's currentUserId hook answers. */
let signedIn: string | null = U1;

/* The hooks of an app with no payment vendor: every action is allowed, and each call is recorded. */
function noVendor() {
  return {
    authorize: (action: BillingAction, about: BillingRequest) => {
      asked.push({ action, about });

      return true;
    },
    currentUserId: () => signedIn,
    currentUserEmail: () => (signedIn === null ? null : "ada@example.com"),
    onPaid: (payment: Payment) => { paid.push(payment); },
    onSubscriptionChanged: (subscription: Subscription) => { changed.push(subscription); },
    onPlanChanged: (change: PlanChange) => { plans.push(change); },
  };
}

function start(user: string | null = U1): void {
  paid = [];
  changed = [];
  plans = [];
  asked = [];
  signedIn = user;

  // A test starts with no session, and billing refuses a request without
  // one before it asks a hook. Staff are signed in when no customer is.
  session.login(user ?? STAFF);

  configure({}, noVendor());
}

/** The ids of a product's monthly and yearly price, and of a second product's monthly price. */
interface Catalog {
  month: string;
  year: string;
  other: string;
}

function catalog(): Catalog {
  const team = upsertProduct({ name: "Team", description: "For a small team.", features: ["Five seats"] });
  const company = upsertProduct({ name: "Company" });

  return {
    month: upsertPrice({ productId: team.id, amountCents: 5000, interval: PriceInterval.Month }).id,
    year: upsertPrice({ productId: team.id, amountCents: 50000, interval: PriceInterval.Year }).id,
    other: upsertPrice({ productId: company.id, amountCents: 20000, interval: PriceInterval.Month }).id,
  };
}

/** A request for a page of one price. */
function asking(id: string, query: Record<string, string> = {}): Request {
  return { params: { id }, query } as unknown as Request;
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

/* The product of a price that is sold. */
function findSubscriptionProduct(priceId: string): string {
  return listPlans().find((plan) => plan.priceId === priceId)?.productId ?? "";
}

/* Runs a call as a deploy machine, which Elements marks in the environment. */
async function onDeployMachine(call: () => Promise<void>): Promise<void> {
  const before = process.env.ELEMENTS_DEPLOY_MACHINE;

  process.env.ELEMENTS_DEPLOY_MACHINE = "1";

  try {
    await call();
  } finally {
    if (before === undefined) {
      delete process.env.ELEMENTS_DEPLOY_MACHINE;
    } else {
      process.env.ELEMENTS_DEPLOY_MACHINE = before;
    }
  }
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("the test checkout and a customer's own subscription", () => {
  test("with no vendor, starting a checkout answers no address and writes nothing", async () => {
    const prices = catalog();

    start();

    equal(testCheckoutOpen(), true);
    equal(await startCheckout(prices.month), { vendorUrl: null });
    equal(customerFor(U1), null);
    equal(changed.length, 0);
    equal(asked, [{ action: BillingAction.ManageOwnSubscription, about: { userId: U1 } }]);
  });

  test("Pay records the customer, a test subscription, its history row and its payment, and calls each hook once", async () => {
    const prices = catalog();

    start();

    const before = Date.now();
    const plan = await payTestCheckout(prices.month, 3);
    const customer = customerFor(U1);

    equal(customer?.email, "ada@example.com");
    equal(customer?.vendor, null);

    equal(plan?.priceId, prices.month);
    equal(plan?.quantity, 3);
    equal(plan?.status, SubscriptionStatus.Active);
    equal(plan?.vendor, TEST_VENDOR);

    const subscription = findSubscription(plan?.subscriptionId ?? "");

    equal(subscription.vendor, TEST_VENDOR);
    equal(subscription.vendorId?.startsWith("test_"), true);
    equal(subscription.startedAt.getTime() >= before, true);
    equal(
      subscription.currentPeriodEndsAt?.getTime(),
      nextPeriodEnd(subscription.startedAt, PriceInterval.Month).getTime(),
    );

    const history = listSubscriptionChanges({ subscriptionId: subscription.id });

    equal(history.length, 1);
    equal(history[0].status, SubscriptionStatus.Active);
    equal(history[0].amountCents, 5000);
    equal(history[0].quantity, 3);
    equal(history[0].occurredAt.getTime(), subscription.startedAt.getTime());

    equal(paid.length, 1);
    equal(paid[0].vendor, TEST_VENDOR);
    equal(paid[0].grossCents, 15000);
    equal(paid[0].feeCents, 0);
    equal(paid[0].netCents, 15000);
    equal(paid[0].subscriptionId, subscription.id);
    equal(paid[0].customerId, customer?.id);
    equal(paid[0].description, "Team, per month");

    equal(changed.length, 1);
    equal(changed[0].id, subscription.id);
    equal(plans.length, 1);
    equal(plans[0].userId, U1);
    equal(plans[0].previous, null);
    equal(plans[0].current?.subscriptionId, subscription.id);
  });

  test("a second Pay returns the same plan and writes nothing more", async () => {
    const prices = catalog();

    start();

    const first = await payTestCheckout(prices.month);
    const second = await payTestCheckout(prices.other, 2);

    equal(second, first);
    equal(listSubscriptions(customerFor(U1)?.id).length, 1);
    equal(paid.length, 1);
    equal(changed.length, 1);
    equal(plans.length, 1);

    const again = await recordTestCheckout({ userId: U1, email: null, priceId: prices.month, quantity: 1 });

    equal(again.isNew, false);
    equal(again.record.id, first?.subscriptionId);
  });

  test("a price that is not sold, and a quantity that is no count, are refused and nothing is written", async () => {
    const prices = catalog();
    const once = upsertPrice({ productId: findSubscriptionProduct(prices.month), amountCents: 900 }).id;

    start();

    equal(await thrownClass(() => payTestCheckout(once)), ValidationError);
    equal(await thrownClass(() => payTestCheckout("not an id")), ValidationError);
    equal(await thrownClass(() => startCheckout(once)), ValidationError);

    const request = { userId: U1, email: null, priceId: prices.month, quantity: 0 };

    equal(await thrownClass(() => recordTestCheckout(request)), ValidationError);
    equal(customerFor(U1), null);
    equal(paid.length, 0);

    // A quantity the page sends that is no whole number of one or more is one.
    equal((await payTestCheckout(prices.month, -4))?.quantity, 1);
  });

  test("a user with a plan starts no second checkout", async () => {
    const prices = catalog();

    start();

    await payTestCheckout(prices.month);

    equal(await thrownClass(() => startCheckout(prices.other)), ValidationError);
  });

  test("with a checkout hook the vendor's checkout is used and the test checkout is closed", async () => {
    const prices = catalog();
    const requests: CheckoutRequest[] = [];

    start();

    configure({}, {
      ...noVendor(),
      checkout: async (request) => {
        requests.push(request);

        return "https://pay.example/session_1";
      },
    });

    equal(testCheckoutOpen(), false);
    equal(await startCheckout(prices.year, 2), { vendorUrl: "https://pay.example/session_1" });
    equal(requests, [{ userId: U1, email: "ada@example.com", priceId: prices.year, quantity: 2, trialDays: null }]);

    equal(await thrownClass(() => loadTestCheckout(asking(prices.year), RES)), NotFoundError);
    equal(await thrownClass(() => payTestCheckout(prices.year)), ForbiddenError);

    const request = { userId: U1, email: null, priceId: prices.year, quantity: 1 };

    equal(await thrownClass(() => recordTestCheckout(request)), ForbiddenError);

    equal(customerFor(U1), null);
    equal(paid.length, 0);
    equal(changed.length, 0);
  });

  test("on a deploy machine with no vendor, a checkout is refused and the test checkout is closed", async () => {
    const prices = catalog();

    start();

    await onDeployMachine(async () => {
      equal(testCheckoutOpen(), false);
      equal(await thrownClass(() => startCheckout(prices.month)), NoPaymentProviderError);
      equal(await thrownClass(() => loadTestCheckout(asking(prices.month), RES)), NotFoundError);
      equal(await thrownClass(() => payTestCheckout(prices.month)), ForbiddenError);
    });

    equal(customerFor(U1), null);
    equal(paid.length, 0);
    equal(testCheckoutOpen(), true);
  });

  test("the test checkout page shows the plan and the total, and says when the user already has a plan", async () => {
    const prices = catalog();

    start();

    const data = await loadTestCheckout(asking(prices.month, { quantity: "4" }), RES);

    equal(data.title, "Test Payment");
    equal(data.plan.name, "Team");
    equal(data.quantity, 4);
    equal(data.totalCents, 20000);
    equal(data.subscribed, false);

    equal(await thrownClass(() => loadTestCheckout(asking("no-such-price"), RES)), NotFoundError);

    await payTestCheckout(prices.month, 4);

    equal((await loadTestCheckout(asking(prices.month), RES)).subscribed, true);
  });

  test("a cancel runs to the period's end, a resume undoes it, and both act on the user's own plan", async () => {
    const prices = catalog();

    start();

    const plan = await payTestCheckout(prices.month);

    start();

    const canceled = await cancelOwnSubscription();

    equal(canceled?.subscriptionId, plan?.subscriptionId);
    equal(canceled?.status, SubscriptionStatus.Active);
    equal(canceled?.canceledAt !== null, true);

    const stored = findSubscription(plan?.subscriptionId ?? "");

    equal(stored.endedAt?.getTime(), stored.currentPeriodEndsAt?.getTime());
    equal(plans.length, 1);
    equal(asked, [{ action: BillingAction.ManageOwnSubscription, about: { userId: U1 } }]);

    const resumed = await resumeOwnSubscription();

    equal(resumed?.canceledAt, null);
    equal(findSubscription(plan?.subscriptionId ?? "").endedAt, null);
    equal(plans.length, 2);

    // A resume with nothing to undo writes nothing.
    await resumeOwnSubscription();

    equal(changed.length, 2);
  });

  test("a switch moves the plan to the new price at once, keeps the period and adds a history row", async () => {
    const prices = catalog();

    start();

    const plan = await payTestCheckout(prices.month);
    const switched = await switchPlan(prices.other, 2);

    equal(switched?.subscriptionId, plan?.subscriptionId);
    equal(switched?.priceId, prices.other);
    equal(switched?.quantity, 2);
    equal(switched?.currentPeriodEndsAt?.getTime(), plan?.currentPeriodEndsAt?.getTime());

    const history = listSubscriptionChanges({ subscriptionId: plan?.subscriptionId });

    equal(history.map((row) => row.amountCents), [5000, 20000]);
    equal(history.map((row) => row.quantity), [1, 2]);

    // Nothing is charged for the switch.
    equal(paid.length, 1);

    equal(await thrownClass(() => switchPlan("not an id")), ValidationError);
  });

  test("a user reaches no subscription but their own", async () => {
    const prices = catalog();

    start();

    const plan = await payTestCheckout(prices.month);
    const stored = findSubscription(plan?.subscriptionId ?? "");

    start(U2);

    equal(await thrownClass(() => cancelOwnSubscription()), NotFoundError);
    equal(await thrownClass(() => resumeOwnSubscription()), NotFoundError);
    equal(await thrownClass(() => switchPlan(prices.other)), NotFoundError);
    equal((await loadMySubscription(asking(""), RES)).plan, null);
    equal((await loadMySubscription(asking(""), RES)).payments, []);

    equal(findSubscription(stored.id), stored);
    equal(changed.length, 0);
  });

  test("a subscription a vendor bills is changed at the vendor, and its page is the manageUrl hook's", async () => {
    const prices = catalog();
    const ada = upsertCustomer({ userId: U1, email: "ada@example.com" });

    start();

    const billed = await upsertSubscription({
      customerId: ada.id,
      priceId: prices.month,
      status: SubscriptionStatus.Active,
      currentPeriodEndsAt: new Date(Date.now() + 30 * DAY),
      vendor: "testpay",
      vendorId: "sub_own_1",
    });

    start();

    equal(await thrownClass(() => cancelOwnSubscription()), ValidationError);
    equal(await thrownClass(() => resumeOwnSubscription()), ValidationError);
    equal(await thrownClass(() => switchPlan(prices.other)), ValidationError);
    equal(findSubscription(billed.id), billed);
    equal(changed.length, 0);

    equal((await loadMySubscription(asking(""), RES)).vendorBilled, true);
    equal((await loadSubscribe(asking(prices.other), RES)).vendorBilled, true);
    equal(await manageAtVendor(), null);

    // With no address to go to, the pages draw no button and say who manages the plan.
    const mine = await loadMySubscription(asking(""), RES);
    const dead = new MySubscription({ data: mine, links: { plans: null } }).toHtml();

    equal(mine.canManage, false);
    equal(dead.includes("Manage billing"), false);
    equal(dead.includes("Cancel subscription"), false);
    equal(dead.includes("This plan is managed by the payment provider."), true);

    const written = new MySubscription({
      data: { ...mine, vendorNote: "Write to billing@example.com to change your plan." },
      links: { plans: null },
    }).toHtml();

    equal(written.includes("Write to billing@example.com to change your plan."), true);
    equal(written.includes("managed by the payment provider"), false);
    equal((await loadSubscribe(asking(prices.other), RES)).canManage, false);

    configure({}, { ...noVendor(), manageUrl: async (userId) => `https://pay.example/portal/${userId}` });

    equal(await manageAtVendor(), `https://pay.example/portal/${U1}`);

    const managed = await loadMySubscription(asking(""), RES);

    equal(managed.canManage, true);
    equal(new MySubscription({ data: managed, links: { plans: null } }).toHtml().includes("Manage billing"), true);
    equal((await loadSubscribe(asking(prices.other), RES)).canManage, true);
  });

  test("a guard that gives the staff actions to nobody still lets a customer cancel their own plan", async () => {
    const prices = catalog();

    start();

    const plan = await payTestCheckout(prices.month);
    const id = plan?.subscriptionId ?? "";

    // The app's guard: a customer holds no staff role.
    configure({}, {
      ...noVendor(),
      authorize: async (action, about) => {
        await Promise.resolve();

        return action === BillingAction.ManageOwnSubscription && about.userId !== null;
      },
    });

    equal(await thrownClass(() => cancelSubscription(id, { at: "now" })), ForbiddenError);
    equal(await thrownClass(() => resumeSubscription(id)), ForbiddenError);
    equal(findSubscription(id).canceledAt, null);

    equal((await cancelOwnSubscription())?.canceledAt !== null, true);
    equal((await resumeOwnSubscription())?.canceledAt, null);
  });

  test("a hook that refuses ManageOwnSubscription stops every customer function and page, and no staff function", async () => {
    const prices = catalog();

    start();

    const plan = await payTestCheckout(prices.month);
    const id = plan?.subscriptionId ?? "";
    const stored = findSubscription(id);

    paid = [];
    changed = [];

    configure({}, {
      ...noVendor(),
      authorize: async (action) => {
        await Promise.resolve();

        return action !== BillingAction.ManageOwnSubscription;
      },
    });

    equal(await thrownClass(() => startCheckout(prices.other)), ForbiddenError);
    equal(await thrownClass(() => payTestCheckout(prices.other)), ForbiddenError);
    equal(await thrownClass(() => switchPlan(prices.other)), ForbiddenError);
    equal(await thrownClass(() => cancelOwnSubscription()), ForbiddenError);
    equal(await thrownClass(() => resumeOwnSubscription()), ForbiddenError);
    equal(await thrownClass(() => manageAtVendor()), ForbiddenError);
    equal(await thrownClass(() => loadMySubscription(asking(""), RES)), ForbiddenError);
    equal(await thrownClass(() => loadSubscribe(asking(prices.month), RES)), ForbiddenError);
    equal(await thrownClass(() => loadTestCheckout(asking(prices.month), RES)), ForbiddenError);

    equal(findSubscription(id), stored);
    equal(paid.length, 0);
    equal(changed.length, 0);

    // The staff action is another one, and is allowed.
    equal((await cancelSubscription(id, { at: "periodEnd" })).canceledAt !== null, true);
    equal((await resumeSubscription(id)).canceledAt, null);
  });

  test("a customer cannot move or resume a subscription nobody charges once the test checkout is closed", async () => {
    const prices = catalog();
    const ada = upsertCustomer({ userId: U1, email: "ada@example.com" });
    const grace = upsertCustomer({ userId: U2, email: "grace@example.com" });

    start();

    // A plan staff gave: no vendor bills it.
    const given = await upsertSubscription({
      customerId: ada.id,
      priceId: prices.month,
      status: SubscriptionStatus.Active,
      currentPeriodEndsAt: new Date(Date.now() + 30 * DAY),
    });

    // A subscription the test checkout made on a development machine.
    const tested = await upsertSubscription({
      customerId: grace.id,
      priceId: prices.month,
      status: SubscriptionStatus.Active,
      currentPeriodEndsAt: new Date(Date.now() + 30 * DAY),
      vendor: TEST_VENDOR,
      vendorId: "test_h1",
    });

    // Staff cancel both at the end of the period.
    await cancelSubscription(given.id, { at: "periodEnd" });
    await cancelSubscription(tested.id, { at: "periodEnd" });

    const givenStored = findSubscription(given.id);
    const testedStored = findSubscription(tested.id);

    for (const [user, stored] of [[U1, givenStored], [U2, testedStored]] as const) {
      start(user);

      await onDeployMachine(async () => {
        equal(testCheckoutOpen(), false);
        equal(await thrownClass(() => switchPlan(prices.other, 9999)), ForbiddenError);
        equal(await thrownClass(() => resumeOwnSubscription()), ForbiddenError);

        // The pages draw neither button.
        const mine = await loadMySubscription(asking(""), RES);
        const page = new MySubscription({ data: mine, links: { plans: "/x-plans" } }).toHtml();

        equal(mine.canSwitch, false);
        equal(page.includes("Resume subscription"), false);
        equal(page.includes("Switch plan"), false);
        equal((await loadSubscribe(asking(prices.other), RES)).canSwitch, false);
      });

      // An app with a payment vendor, on a development machine.
      configure({}, { ...noVendor(), checkout: () => "https://pay.example/session_h1" });

      equal(testCheckoutOpen(), false);
      equal(await thrownClass(() => switchPlan(prices.other, 9999)), ForbiddenError);
      equal(await thrownClass(() => resumeOwnSubscription()), ForbiddenError);

      equal(findSubscription(stored.id), stored);
      equal(plans.length, 0);
      equal(changed.length, 0);
    }

    // Staff still make both changes.
    start();

    await onDeployMachine(async () => {
      equal((await resumeSubscription(given.id)).canceledAt, null);
      equal((await changeSubscriptionPlan(given.id, prices.other, 2)).priceId, prices.other);
    });
  });

  test("with no authorize hook every customer function refuses, and nobody signed in is an AuthError", async () => {
    const prices = catalog();

    session.login(U1);
    configure({}, { currentUserId: () => U1 });

    equal(await thrownClass(() => startCheckout(prices.month)), ForbiddenError);
    equal(await thrownClass(() => payTestCheckout(prices.month)), ForbiddenError);
    equal(await thrownClass(() => cancelOwnSubscription()), ForbiddenError);
    equal(await thrownClass(() => loadMySubscription(asking(""), RES)), ForbiddenError);

    // A hook that allows everyone, with nobody signed in.
    start(null);

    equal(await thrownClass(() => startCheckout(prices.month)), AuthError);
    equal(await thrownClass(() => payTestCheckout(prices.month)), AuthError);
    equal(await thrownClass(() => cancelOwnSubscription()), AuthError);
    equal(await thrownClass(() => loadMySubscription(asking(""), RES)), AuthError);
    equal(await thrownClass(() => loadTestCheckout(asking(prices.month), RES)), AuthError);

    // The hook is not asked to decide for nobody.
    equal(asked, []);

    // With no currentUserId hook everyone is signed out.
    configure({}, { authorize: () => true });

    equal(await thrownClass(() => payTestCheckout(prices.month)), AuthError);
    equal(customerFor(U1), null);
  });

  test("the subscribe page shows a visitor the price and asks the hook nothing", async () => {
    const prices = catalog();

    start(null);

    const data = await loadSubscribe(asking(prices.month, { quantity: "2" }), RES);

    equal(data.signedIn, false);
    equal(data.title, "Subscribe");
    equal(data.plan.priceId, prices.month);
    equal(data.other?.priceId, prices.year);
    equal(data.quantity, 2);
    equal(data.current, null);
    equal(asked, []);

    equal(await thrownClass(() => loadSubscribe(asking("no-such-price"), RES)), NotFoundError);

    start();

    await payTestCheckout(prices.month);

    const switching = await loadSubscribe(asking(prices.other), RES);

    equal(switching.title, "Switch Plan");
    equal(switching.current?.priceId, prices.month);
    equal(switching.vendorBilled, false);
    equal(switching.other, null);
  });

  test("the subscription page lists the user's newest payments", async () => {
    const prices = catalog();

    start();

    await payTestCheckout(prices.month);

    const data = await loadMySubscription(asking(""), RES);

    equal(data.title, "Subscription");
    equal(data.plan?.productName, "Team");
    equal(data.vendorBilled, false);
    equal(data.payments.length, 1);
    equal(data.payments[0].grossCents, 5000);
    equal(listCustomerActivity(customerFor(U1)?.id ?? "", 1).length, 1);
  });

  test("the subscription page sends a customer only what it draws of a payment, and not the fee the vendor kept", async () => {
    const ada = upsertCustomer({ userId: U1, email: "ada@example.com" });

    start();

    await recordPayment({
      vendor: "testpay",
      vendorId: "ch_m6_secret",
      customerId: ada.id,
      grossCents: 5000,
      feeCents: 175,
      description: "Team, monthly",
    });

    const data = await loadMySubscription(asking(""), RES);

    equal(Object.keys(data.payments[0]).sort(), [
      "currency",
      "description",
      "grossCents",
      "kind",
      "occurredAt",
      "state",
    ]);
    equal(data.payments[0].grossCents, 5000);

    const sent = JSON.stringify(data);

    equal(sent.includes("feeCents"), false);
    equal(sent.includes("netCents"), false);
    equal(sent.includes("175"), false);
    equal(sent.includes("4825"), false);
    equal(sent.includes("ch_m6_secret"), false);

    const page = new MySubscription({ data, links: { plans: null } }).toHtml();

    equal(page.includes("Team, monthly"), true);
    equal(page.includes("$50"), true);
  });

  test("resumeSubscription refuses one that has ended and returns one with no cancel as it is", async () => {
    const prices = catalog();

    start();

    const plan = await payTestCheckout(prices.month);
    const id = plan?.subscriptionId ?? "";
    const stored = findSubscription(id);

    equal(await resumeSubscription(id), stored);

    await cancelSubscription(id, { at: "now" });

    equal(await thrownClass(() => resumeSubscription(id)), ValidationError);
    equal(await thrownClass(() => changeSubscriptionPlan(id, prices.other, 1)), ValidationError);
    equal(await currentPlan(U1), null);
  });

  test("the plans of a product are one choice with its two prices, the lowest price first", () => {
    const prices = catalog();
    const choices = planChoices(listPlans());

    equal(choices.map((choice) => choice.name), ["Team", "Company"]);
    equal(choices[0].monthly?.priceId, prices.month);
    equal(choices[0].yearly?.priceId, prices.year);
    equal(choices[0].features, ["Five seats"]);
    equal(choices[1].monthly?.priceId, prices.other);
    equal(choices[1].yearly, null);
  });

  test("a period ends a month or a year later, on the last day of a shorter month", () => {
    const jan31 = new Date("2027-01-31T10:30:00Z");
    const feb28 = nextPeriodEnd(jan31, PriceInterval.Month);

    equal(feb28.toISOString(), "2027-02-28T10:30:00.000Z");
    equal(nextPeriodEnd(feb28, PriceInterval.Month, 31).toISOString(), "2027-03-31T10:30:00.000Z");
    equal(nextPeriodEnd(new Date("2026-12-15T00:00:00Z"), PriceInterval.Month).toISOString(), "2027-01-15T00:00:00.000Z");
    equal(nextPeriodEnd(new Date("2028-02-29T00:00:00Z"), PriceInterval.Year).toISOString(), "2029-02-28T00:00:00.000Z");
  });
});
