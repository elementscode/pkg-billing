/**
 * These tests commit for real, because they run two transactions at the
 * same moment, and prove a rollback: a test's own transaction would hold
 * both. Every row they commit belongs to a product named
 * "concurrentcheckout" or to one of the two users below, and each test
 * removes what it wrote. Their subscriptions are paid for in 2031, later
 * than any moment another test file renews at, so a renewal in another
 * file never finds them due.
 *
 * @test tx=false
 */
import { test, equal, db } from "@elements/app";
import { configure } from "./configure";
import { PriceInterval, Recorded, Subscription, SubscriptionStatus } from "./models";
import { renewTestSubscriptions } from "./renewal";
import {
  cancelSubscriptionRecord,
  findSubscription,
  upsertPrice,
  upsertProduct,
} from "./services";
import { recordTestCheckout } from "./test-checkout";

const MARK = "concurrentcheckout";

const U1 = "019b0000-0000-7000-8000-00000000cc01";

function cleanUp(): void {
  db.query`
    delete from billing.payments
    where customerId in (select id from billing.customers where userId = ${U1})
  `;

  db.query`
    delete from billing.subscriptions
    where customerId in (select id from billing.customers where userId = ${U1})
  `;

  db.query`
    delete from billing.customers
    where userId = ${U1}
  `;

  db.query`
    delete from billing.prices
    where productId in (select id from billing.products where name = ${MARK})
  `;

  db.query`
    delete from billing.products
    where name = ${MARK}
  `;

  configure();
}

/** The id of a monthly price of $50.00. */
function monthlyPrice(): string {
  const product = upsertProduct({ name: MARK });

  return upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month }).id;
}

function subscriptionRows(): number {
  return db.query<{ n: number }>`
    select count(*)::int as n
    from billing.subscriptions s
    join billing.customers c on c.id = s.customerId
    where c.userId = ${U1}
  `.firstOrThrow().n;
}

function paymentRows(): number {
  return db.query<{ n: number }>`
    select count(*)::int as n
    from billing.payments p
    join billing.customers c on c.id = p.customerId
    where c.userId = ${U1}
  `.firstOrThrow().n;
}

/* What a promise came to: its value, or the message of its error. */
async function outcome<Value>(promise: Promise<Value>): Promise<Value | string> {
  try {
    return await promise;
  } catch (error) {
    return (error as Error).message;
  }
}

/* Hooks that wait, as ones that post to a ledger do, so the first
   transaction is still open when the second starts. */
function slowHooks(): void {
  configure({}, {
    onPaid: async () => {
      await new Promise((done) => setTimeout(done, 150));
    },
    onSubscriptionChanged: async () => {
      await new Promise((done) => setTimeout(done, 50));
    },
  });
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("the test checkout at the same moment", () => {
  test("two presses of Pay at the same moment make one subscription and one payment", async () => {
    cleanUp();

    const priceId = monthlyPrice();

    slowHooks();

    const request = { userId: U1, email: "ada@example.com", priceId, quantity: 1 };
    const paidAt = new Date("2031-01-15T00:00:00Z");
    const one = outcome(recordTestCheckout(request, paidAt));
    const two = outcome(recordTestCheckout(request, paidAt));
    const results = [await one, await two];

    equal(results.filter((result) => typeof result === "string"), []);

    const recorded = results as Recorded<Subscription>[];

    equal(recorded[0].record.id, recorded[1].record.id);
    equal(recorded.filter((each) => each.isNew).length, 1);
    equal(subscriptionRows(), 1);
    equal(paymentRows(), 1);

    cleanUp();
  });

  test("two runs of the renewal at the same moment pay for the period once", async () => {
    cleanUp();

    const priceId = monthlyPrice();
    const paidAt = new Date("2031-01-15T00:00:00Z");
    const subscription = (await recordTestCheckout({ userId: U1, email: null, priceId, quantity: 1 }, paidAt)).record;

    slowHooks();

    const later = new Date("2031-02-20T00:00:00Z");
    const results = [outcome(renewTestSubscriptions(later)), outcome(renewTestSubscriptions(later))];
    const counts = [await results[0], await results[1]];

    equal(counts.filter((result) => typeof result === "string"), []);
    equal(paymentRows(), 2);
    equal(findSubscription(subscription.id).currentPeriodEndsAt?.toISOString(), "2031-03-15T00:00:00.000Z");

    cleanUp();
  });

  test("a renewal and a cancel at the same moment leave the subscription renewed and set to end, or ended and not paid for", async () => {
    cleanUp();

    const priceId = monthlyPrice();
    const paidAt = new Date("2031-01-15T00:00:00Z");
    const subscription = (await recordTestCheckout({ userId: U1, email: null, priceId, quantity: 1 }, paidAt)).record;

    slowHooks();

    const later = new Date("2031-02-20T00:00:00Z");
    const renewal = outcome(renewTestSubscriptions(later));
    const cancel = outcome(cancelSubscriptionRecord(subscription.id, { at: "periodEnd" }));
    const results = [await renewal, await cancel];

    equal(results.filter((result) => typeof result === "string"), []);

    // The renewal's next run, as the job's next hour.
    await renewTestSubscriptions(later);

    const stored = findSubscription(subscription.id);
    const renewedFirst = stored.status === SubscriptionStatus.Active;

    if (renewedFirst) {
      // The period was paid for, then the cancel set the end to the new period's end.
      equal(paymentRows(), 2);
      equal(stored.currentPeriodEndsAt?.toISOString(), "2031-03-15T00:00:00.000Z");
      equal(stored.endedAt?.getTime(), stored.currentPeriodEndsAt?.getTime());
    } else {
      // The cancel set the end to the period that had run out, and the renewal ended it there.
      equal(stored.status, SubscriptionStatus.Canceled);
      equal(paymentRows(), 1);
      equal(stored.endedAt?.toISOString(), "2031-02-15T00:00:00.000Z");
    }

    equal(stored.canceledAt !== null, true);

    cleanUp();
  });

  test("an onPaid that throws leaves the subscription's period as it was, and the next run pays for it", async () => {
    cleanUp();

    const priceId = monthlyPrice();
    const paidAt = new Date("2031-01-15T00:00:00Z");
    const subscription = (await recordTestCheckout({ userId: U1, email: null, priceId, quantity: 1 }, paidAt)).record;

    configure({}, { onPaid: () => { throw new Error("the ledger refused the entry"); } });

    const later = new Date("2031-02-20T00:00:00Z");

    equal(await outcome(renewTestSubscriptions(later)), "the ledger refused the entry");
    equal(findSubscription(subscription.id), subscription);
    equal(paymentRows(), 1);

    // A Pay whose hook throws leaves no customer, subscription or payment.
    cleanUp();

    const again = monthlyPrice();

    configure({}, { onPaid: () => { throw new Error("the ledger refused the entry"); } });

    const refused = await outcome(recordTestCheckout({ userId: U1, email: null, priceId: again, quantity: 1 }));

    equal(refused, "the ledger refused the entry");
    equal(subscriptionRows(), 0);
    equal(paymentRows(), 0);

    configure();

    const paid = (await recordTestCheckout({ userId: U1, email: null, priceId: again, quantity: 1 }, paidAt)).record;

    equal(await renewTestSubscriptions(later), { renewed: 1, converted: 0, ended: 0 });
    equal(findSubscription(paid.id).currentPeriodEndsAt?.toISOString(), "2031-03-15T00:00:00.000Z");
    equal(paymentRows(), 2);

    cleanUp();
  });
});
