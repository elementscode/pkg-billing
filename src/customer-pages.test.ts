import { Request, Response, session, test, equal } from "@elements/app";
import { configure } from "./configure";
import { PriceInterval } from "./models";
import loadMySubscription from "./pages/my-subscription";
import { MySubscription } from "./pages/my-subscription/template";
import loadPlans from "./pages/plans";
import { Plans } from "./pages/plans/template";
import loadSubscribe from "./pages/subscribe";
import { Subscribe } from "./pages/subscribe/template";
import loadTestCheckout from "./pages/test-checkout";
import { TestCheckout } from "./pages/test-checkout/template";
import { cancelSubscriptionRecord, upsertPrice, upsertProduct } from "./services";
import { recordTestCheckout } from "./test-checkout";

const RES = {} as Response;

const U1 = "019b0000-0000-7000-8000-0000000000f1";

/* Who is signed in, as the app's currentUserId hook answers. */
let signedIn: string | null = null;

function start(user: string | null): void {
  signedIn = user;

  // A test starts with no session, and billing refuses a customer's action
  // without one before it asks a hook.
  if (user !== null) {
    session.login(user);
  }

  configure({}, { authorize: () => true, currentUserId: () => signedIn });
}

/** A request with an id and a query, as a page's load reads them. */
function asking(id: string, query: Record<string, string> = {}): Request {
  return { params: { id }, query } as unknown as Request;
}

/** The value of every href in a page's HTML, in the page's order. */
function hrefsOf(page: string): string[] {
  return [...page.matchAll(/href=(['"])(.*?)\1/g)].map((found) => found[2]);
}

/** The links of a page that are not a query on the address the browser is at. */
function appLinks(page: string): string[] {
  return hrefsOf(page).filter((href) => !href.startsWith("?"));
}

/* Links no other code would produce. */
const PLANS_LINKS = {
  subscribe: (priceId: string) => `/x-subscribe/${priceId}`,
  subscription: "/x-mine",
};

const SUBSCRIBE_LINKS = {
  plans: "/x-plans",
  subscribe: (priceId: string, quantity: number) => `/x-subscribe/${priceId}/${quantity}`,
  signIn: (priceId: string, quantity: number) => `/x-signin/${priceId}/${quantity}`,
  testCheckout: (priceId: string, quantity: number) => `/x-test/${priceId}/${quantity}`,
  subscription: "/x-mine",
};

const TEST_LINKS = {
  paid: "/x-mine",
  canceled: (priceId: string, quantity: number) => `/x-subscribe/${priceId}/${quantity}`,
};

/** A product with a monthly and a yearly price, and a second with a monthly price. */
function catalog(): { month: string; year: string; other: string } {
  const team = upsertProduct({ name: "Team", description: "For a small team.", features: ["Five seats"] });
  const company = upsertProduct({ name: "Company" });

  return {
    month: upsertPrice({ productId: team.id, amountCents: 5000, interval: PriceInterval.Month }).id,
    year: upsertPrice({ productId: team.id, amountCents: 50000, interval: PriceInterval.Year }).id,
    other: upsertPrice({ productId: company.id, amountCents: 20000, interval: PriceInterval.Month }).id,
  };
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("billing's customer pages", () => {
  test("the plans page offers each product at the page's interval, and every link is the app's", async () => {
    const prices = catalog();

    start(null);

    const data = await loadPlans(asking(""), RES);

    equal(data.interval, PriceInterval.Month);
    equal(data.bothIntervals, true);
    equal(data.currentProductId, null);

    const monthly = new Plans({ data, links: PLANS_LINKS }).toHtml();

    equal(appLinks(monthly), [`/x-subscribe/${prices.month}`, `/x-subscribe/${prices.other}`]);
    equal(hrefsOf(monthly).includes("?interval=year"), true);
    equal(monthly.includes(">$50<"), true);
    equal(monthly.includes("a month"), true);

    // With no plan recommended, no button of the page is filled.
    equal(monthly.includes("is-primary"), false);
    equal(monthly.includes("Recommended"), false);
    equal(monthly.includes("Five seats"), true);
    equal(monthly.includes("Your plan"), false);

    const yearly = new Plans({
      data: await loadPlans(asking("", { interval: "year" }), RES),
      links: PLANS_LINKS,
    }).toHtml();

    // A product with no yearly price keeps its monthly one.
    equal(appLinks(yearly), [`/x-subscribe/${prices.year}`, `/x-subscribe/${prices.other}`]);
    equal(yearly.includes("Billed once a year, $100 less than twelve months"), true);
  });

  test("the plans page writes the app's intro and unit, and the recommended plan has the one filled button", async () => {
    const prices = catalog();

    start(null);

    const data = await loadPlans(asking(""), RES);

    equal(data.intro, null);
    equal(data.unit, null);
    equal(data.recommendedProductId, null);

    const page = new Plans({
      data: {
        ...data,
        intro: "Priced by the seat.",
        unit: "seat",
        recommendedProductId: data.choices[1].productId,
      },
      links: PLANS_LINKS,
    }).toHtml();

    equal(page.includes("Priced by the seat."), true);
    equal(page.includes("a seat, each month"), true);
    equal(page.split("Recommended").length - 1, 1);
    equal(page.split("is-primary").length - 1, 1);
    equal(appLinks(page), [`/x-subscribe/${prices.month}`, `/x-subscribe/${prices.other}`]);

    // A price with cents keeps them.
    const odd = upsertProduct({ name: "Odd" });

    upsertPrice({ productId: odd.id, amountCents: 950, interval: PriceInterval.Month });

    const withCents = new Plans({ data: await loadPlans(asking(""), RES), links: PLANS_LINKS }).toHtml();

    equal(withCents.includes(">$9.50<"), true);
  });

  test("the plans page marks the user's plan and leads to their subscription, or to nothing with a null link", async () => {
    const prices = catalog();

    start(U1);

    await recordTestCheckout({ userId: U1, email: null, priceId: prices.year, quantity: 1 });

    const data = await loadPlans(asking(""), RES);

    // The page opens on the interval of the user's own plan.
    equal(data.interval, PriceInterval.Year);
    equal(data.currentPriceId, prices.year);

    const page = new Plans({ data, links: PLANS_LINKS }).toHtml();

    equal(page.includes("Your plan"), true);
    equal(appLinks(page), ["/x-mine", `/x-subscribe/${prices.other}`]);

    const unlinked = new Plans({ data, links: { ...PLANS_LINKS, subscription: null } }).toHtml();

    equal(unlinked.includes("Your plan"), true);
    equal(appLinks(unlinked), [`/x-subscribe/${prices.other}`]);
  });

  test("the plans page with nothing for sale says so and links nowhere", async () => {
    start(null);

    const page = new Plans({ data: await loadPlans(asking(""), RES), links: PLANS_LINKS }).toHtml();

    equal(page.includes("No plans yet."), true);
    equal(hrefsOf(page), []);
  });

  test("the subscribe page leads a visitor to sign in with the price and quantity, and a user to nothing but the app's links", async () => {
    const prices = catalog();

    start(null);

    const visitor = new Subscribe({
      data: await loadSubscribe(asking(prices.month, { quantity: "3" }), RES),
      links: SUBSCRIBE_LINKS,
    }).toHtml();

    // The link to the yearly price keeps the quantity.
    equal(appLinks(visitor), ["/x-plans", `/x-subscribe/${prices.year}/3`, `/x-signin/${prices.month}/3`]);
    equal(visitor.includes("Pay by the year instead, $500 a year"), true);
    equal(visitor.includes(">Plans<"), true);
    equal(visitor.includes("Sign in to subscribe"), true);
    equal(visitor.includes("Continue to payment"), false);

    start(U1);

    const user = new Subscribe({
      data: { ...(await loadSubscribe(asking(prices.month), RES)), quantityLabel: "Seats", unit: "seat" },
      links: { ...SUBSCRIBE_LINKS, plans: null },
    }).toHtml();

    equal(appLinks(user), [`/x-subscribe/${prices.year}/1`]);
    equal(user.includes("$50 a seat, each month"), true);

    const named = new Subscribe({
      data: { ...(await loadSubscribe(asking(prices.month), RES)), backText: "Pricing" },
      links: SUBSCRIBE_LINKS,
    }).toHtml();

    equal(named.includes(">Pricing<"), true);
    equal(user.includes("Continue to payment"), true);
    equal(user.includes("Seats"), true);

    await recordTestCheckout({ userId: U1, email: null, priceId: prices.month, quantity: 1 });

    const own = new Subscribe({
      data: await loadSubscribe(asking(prices.month), RES),
      links: SUBSCRIBE_LINKS,
    }).toHtml();

    equal(own.includes("This is your plan."), true);
    equal(appLinks(own), ["/x-plans", `/x-subscribe/${prices.year}/1`, "/x-mine"]);

    const switching = new Subscribe({
      data: await loadSubscribe(asking(prices.other), RES),
      links: SUBSCRIBE_LINKS,
    }).toHtml();

    equal(switching.includes("Switch plan"), true);
    equal(switching.includes("Your plan changes now."), true);
    equal(appLinks(switching), ["/x-plans"]);
  });

  test("the subscribe page keeps the quantity of a user's plan when the query names none", async () => {
    const prices = catalog();

    start(null);
    equal((await loadSubscribe(asking(prices.month), RES)).quantity, 1);

    start(U1);
    equal((await loadSubscribe(asking(prices.month), RES)).quantity, 1);

    await recordTestCheckout({ userId: U1, email: null, priceId: prices.month, quantity: 4 });

    equal((await loadSubscribe(asking(prices.other), RES)).quantity, 4);
    equal((await loadSubscribe(asking(prices.year), RES)).quantity, 4);
    equal((await loadSubscribe(asking(prices.other, { quantity: "2" }), RES)).quantity, 2);
  });

  test("the test checkout page says no card is charged, and Cancel leads back with the price and quantity", async () => {
    const prices = catalog();

    start(U1);

    const page = new TestCheckout({
      data: await loadTestCheckout(asking(prices.month, { quantity: "2" }), RES),
      links: TEST_LINKS,
    }).toHtml();

    equal(page.includes("Test payment: no card is charged"), true);
    equal(page.includes("$100"), true);
    equal(page.includes("$100.00"), false);
    equal(appLinks(page), [`/x-subscribe/${prices.month}/2`]);

    await recordTestCheckout({ userId: U1, email: null, priceId: prices.month, quantity: 2 });

    const after = new TestCheckout({
      data: await loadTestCheckout(asking(prices.month, { quantity: "2" }), RES),
      links: TEST_LINKS,
    }).toHtml();

    equal(after.includes("You already have a plan"), true);
    equal(appLinks(after), ["/x-mine"]);
  });

  test("the subscription page shows the plan, what happens next and the payments, and with no plan leads to the plans", async () => {
    const prices = catalog();

    start(U1);

    const none = new MySubscription({
      data: await loadMySubscription(asking(""), RES),
      links: { plans: "/x-plans" },
    }).toHtml();

    equal(none.includes("No subscription."), true);
    equal(appLinks(none), ["/x-plans"]);

    const unlinked = new MySubscription({
      data: await loadMySubscription(asking(""), RES),
      links: { plans: null },
    }).toHtml();

    equal(hrefsOf(unlinked), []);

    const paid = await recordTestCheckout({ userId: U1, email: null, priceId: prices.month, quantity: 1 });

    const running = new MySubscription({
      data: await loadMySubscription(asking(""), RES),
      links: { plans: "/x-plans" },
    }).toHtml();

    equal(running.includes("Renews on"), true);
    equal(running.includes("Cancel subscription"), true);
    equal(running.includes("Resume subscription"), false);
    equal(running.includes("Team, per month"), true);
    equal(running.includes(">Paid<"), true);
    equal(running.includes("$50 a month"), true);
    equal(appLinks(running), ["/x-plans"]);

    const seats = new MySubscription({
      data: {
        ...(await loadMySubscription(asking(""), RES)),
        plan: { ...(await loadMySubscription(asking(""), RES)).plan!, quantity: 3 },
        quantityLabel: "Seats",
        unit: "seat",
      },
      links: { plans: null },
    }).toHtml();

    equal(seats.includes("$50 a seat, each month, 3 seats"), true);

    await cancelSubscriptionRecord(paid.record.id, { at: "periodEnd" });

    const canceled = new MySubscription({
      data: await loadMySubscription(asking(""), RES),
      links: { plans: null },
    }).toHtml();

    equal(canceled.includes("Ends on"), true);
    equal(canceled.includes("Resume subscription"), true);
    equal(hrefsOf(canceled), []);
  });
});
