import { Request, Response, ValidationError, session, test, equal } from "@elements/app";
import { saveProduct } from "./catalog";
import { configure } from "./configure";
import { CheckoutRequest, Payment, PlanChange, PriceInterval, SubscriptionStatus, TEST_VENDOR } from "./models";
import loadPlans from "./pages/plans";
import { Plans } from "./pages/plans/template";
import loadSubscribe from "./pages/subscribe";
import { Subscribe } from "./pages/subscribe/template";
import loadTestCheckout from "./pages/test-checkout";
import { TestCheckout } from "./pages/test-checkout/template";
import { renewTestSubscriptions } from "./renewal";
import {
  cancelSubscriptionRecord,
  currentPlan,
  findPlanForSale,
  findProduct,
  findSubscription,
  listPlans,
  listSubscriptionChanges,
  trialDaysFor,
  upsertPrice,
  upsertProduct,
} from "./services";
import { cancelOwnSubscription, payTestCheckout, startCheckout } from "./subscribe";
import { recordTestCheckout } from "./test-checkout";

/*
 * The clock is moved by the argument: recordTestCheckout and
 * renewTestSubscriptions both take the moment they run at.
 */

const RES = {} as Response;

const U1 = "019b0000-0000-7000-8000-0000000000a7";
const U2 = "019b0000-0000-7000-8000-0000000000a8";

const DAY = 24 * 60 * 60 * 1000;

/* What the hooks were called with, in order. */
let paid: Payment[] = [];
let plans: PlanChange[] = [];

/* Who is signed in, as the app's currentUserId hook answers. */
let signedIn: string | null = U1;

function start(user: string | null = U1): void {
  paid = [];
  plans = [];
  signedIn = user;

  // A test starts with no session, and billing refuses a request without
  // one before it asks a hook.
  session.login(user ?? "019b0000-0000-7000-8000-0000000000a1");

  configure({}, {
    authorize: () => true,
    currentUserId: () => signedIn,
    onPaid: (payment) => { paid.push(payment); },
    onPlanChanged: (change) => { plans.push(change); },
  });
}

/** A product with a 14 day trial and a monthly price of $299.00, and one with no trial. */
function catalog(): { trial: string; plain: string } {
  const team = upsertProduct({ name: "Team", trialDays: 14 });
  const solo = upsertProduct({ name: "Solo" });

  return {
    trial: upsertPrice({ productId: team.id, amountCents: 29900, interval: PriceInterval.Month }).id,
    plain: upsertPrice({ productId: solo.id, amountCents: 9900, interval: PriceInterval.Month }).id,
  };
}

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

const NOTHING = { renewed: 0, converted: 0, ended: 0 };

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("a product's trial", () => {
  test("the products page saves the days of a trial, and refuses what is not a count of days", async () => {
    start();

    const saved = saveProduct({ name: "Team", description: "", features: [], active: true, trialDays: "14" });

    equal(saved.trialDays, 14);
    equal(findProduct(saved.id).trialDays, 14);

    // Left out, the trial stays. Empty, it is removed.
    equal(saveProduct({ id: saved.id, name: "Team", description: "", features: [], active: true }).trialDays, 14);
    equal(saveProduct({ ...saved, description: "", trialDays: "" }).trialDays, null);

    equal(await thrownClass(() => saveProduct({ ...saved, description: "", trialDays: "two weeks" })), ValidationError);
    equal(await thrownClass(() => saveProduct({ ...saved, description: "", trialDays: "0" })), ValidationError);
    equal(await thrownClass(() => saveProduct({ ...saved, description: "", trialDays: "1.5" })), ValidationError);
    equal(findProduct(saved.id).trialDays, null);
  });

  test("the database refuses a trial of no days", async () => {
    let refused = false;

    try {
      upsertProduct({ name: "Team", trialDays: 0 });
    } catch {
      refused = true;
    }

    equal(refused, true);
  });

  test("a plan for sale has its product's trial", () => {
    const prices = catalog();

    equal(findPlanForSale(prices.trial)?.trialDays, 14);
    equal(findPlanForSale(prices.plain)?.trialDays, null);
    equal(listPlans().map((plan) => plan.trialDays), [null, 14]);
  });

  test("the test checkout starts a trial with no payment, and the renewal charges when the trial ends", async () => {
    const prices = catalog();

    start();

    const at = new Date("2026-05-01T09:00:00Z");
    const started = await recordTestCheckout({ userId: U1, email: null, priceId: prices.trial, quantity: 2 }, at);
    const trial = started.record;

    equal(started.isNew, true);
    equal(trial.status, SubscriptionStatus.Trialing);
    equal(trial.vendor, TEST_VENDOR);
    equal(trial.startedAt.toISOString(), "2026-05-01T09:00:00.000Z");
    equal(trial.trialEndsAt?.toISOString(), "2026-05-15T09:00:00.000Z");
    equal(trial.currentPeriodEndsAt?.toISOString(), "2026-05-15T09:00:00.000Z");
    equal(paid.length, 0);

    // The user has the plan from the first day of the trial.
    equal(plans.length, 1);
    equal(plans[0].current?.status, SubscriptionStatus.Trialing);
    equal((await currentPlan(U1))?.subscriptionId, trial.id);

    equal(await renewTestSubscriptions(new Date("2026-05-15T08:59:59Z")), NOTHING);
    equal(paid.length, 0);

    equal(await renewTestSubscriptions(new Date("2026-05-15T09:00:00Z")), { renewed: 0, converted: 1, ended: 0 });

    const converted = findSubscription(trial.id);

    equal(converted.status, SubscriptionStatus.Active);
    equal(converted.currentPeriodEndsAt?.toISOString(), "2026-06-15T09:00:00.000Z");
    equal(paid.length, 1);
    equal(paid[0].grossCents, 59800);
    equal(paid[0].occurredAt.toISOString(), "2026-05-15T09:00:00.000Z");

    const history = listSubscriptionChanges({ subscriptionId: trial.id });

    equal(history.map((row) => row.status), [SubscriptionStatus.Trialing, SubscriptionStatus.Active]);

    // The same moment again charges nothing more, and the next month is a renewal.
    equal(await renewTestSubscriptions(new Date("2026-05-15T09:00:00Z")), NOTHING);
    equal(await renewTestSubscriptions(new Date("2026-06-15T09:00:00Z")), { renewed: 1, converted: 0, ended: 0 });
    equal(paid.length, 2);
  });

  test("a cancel during the trial ends the subscription at the trial's end with nothing charged", async () => {
    const prices = catalog();

    start();

    const plan = await payTestCheckout(prices.trial);

    equal(plan?.status, SubscriptionStatus.Trialing);

    const trialEndsAt = plan?.trialEndsAt as Date;
    const canceled = await cancelOwnSubscription();

    equal(canceled?.status, SubscriptionStatus.Trialing);
    equal(canceled?.canceledAt !== null, true);
    equal(findSubscription(plan?.subscriptionId ?? "").endedAt?.getTime(), trialEndsAt.getTime());

    equal(await renewTestSubscriptions(new Date(trialEndsAt.getTime() - DAY)), NOTHING);
    equal(await renewTestSubscriptions(trialEndsAt), { renewed: 0, converted: 0, ended: 1 });

    equal(findSubscription(plan?.subscriptionId ?? "").status, SubscriptionStatus.Canceled);
    equal(await currentPlan(U1), null);
    equal(paid.length, 0);
    equal(plans[plans.length - 1].current, null);

    equal(await renewTestSubscriptions(new Date(trialEndsAt.getTime() + 60 * DAY)), NOTHING);
    equal(paid.length, 0);
  });

  test("a user who has had a trial of a product gets no second one, and pays at once", async () => {
    const prices = catalog();
    const team = findPlanForSale(prices.trial);

    start();

    equal(team ? trialDaysFor(U1, team) : 0, 14);
    equal(team ? trialDaysFor(null, team) : 0, 14);

    const first = (await recordTestCheckout({ userId: U1, email: null, priceId: prices.trial, quantity: 1 })).record;

    await cancelSubscriptionRecord(first.id, { at: "now" });

    equal(team ? trialDaysFor(U1, team) : 0, null);
    equal(team ? trialDaysFor(U2, team) : 0, 14);
    equal((await loadSubscribe(asking(prices.trial), RES)).trialDays, null);
    equal((await loadTestCheckout(asking(prices.trial), RES)).totalCents, 29900);

    const again = await payTestCheckout(prices.trial);

    equal(again?.status, SubscriptionStatus.Active);
    equal(again?.trialEndsAt, null);
    equal(paid.length, 1);
    equal(paid[0].grossCents, 29900);
  });

  test("the checkout hook is given the trial, and no trial for a user who has had one", async () => {
    const prices = catalog();
    const requests: CheckoutRequest[] = [];

    start();

    const first = (await recordTestCheckout({ userId: U2, email: null, priceId: prices.trial, quantity: 1 })).record;

    await cancelSubscriptionRecord(first.id, { at: "now" });

    configure({}, {
      authorize: () => true,
      currentUserId: () => signedIn,
      checkout: (request) => {
        requests.push(request);

        return "https://pay.example/session";
      },
    });

    await startCheckout(prices.trial);
    await startCheckout(prices.plain);

    signedIn = U2;

    await startCheckout(prices.trial);

    equal(requests.map((request) => request.trialDays), [14, null, null]);
  });

  test("the plans, subscribe and test checkout pages say the trial", async () => {
    const prices = catalog();

    start();

    const plansPage = new Plans({
      data: await loadPlans(asking(""), RES),
      links: { subscribe: (priceId) => `/x-subscribe/${priceId}`, subscription: null },
    }).toHtml();

    equal(plansPage.includes("Start 14 day trial"), true);
    equal(plansPage.includes(">14 day trial<"), true);
    equal(plansPage.split("Subscribe").length - 1, 1);

    const subscribeData = await loadSubscribe(asking(prices.trial, { quantity: "2" }), RES);

    equal(subscribeData.trialDays, 14);

    const subscribePage = new Subscribe({
      data: subscribeData,
      links: {
        plans: null,
        subscribe: () => "/x",
        signIn: () => "/x",
        testCheckout: () => "/x",
        subscription: "/x",
      },
    }).toHtml();

    equal(subscribePage.includes("14 day trial"), true);
    equal(subscribePage.includes("$598 a month"), true);

    const testData = await loadTestCheckout(asking(prices.trial, { quantity: "2" }), RES);

    equal(testData.trialDays, 14);
    equal(testData.totalCents, 0);
    equal(Math.round(((testData.trialEndsAt?.getTime() ?? 0) - Date.now()) / DAY), 14);

    const testPage = new TestCheckout({ data: testData, links: { paid: "/x", canceled: () => "/x" } }).toHtml();

    equal(testPage.includes("Start 14 day trial"), true);
    equal(testPage.includes("$598 a month"), true);

    // A product with no trial is paid for at once.
    const plain = await loadTestCheckout(asking(prices.plain), RES);

    equal(plain.trialDays, null);
    equal(plain.totalCents, 9900);
  });
});
