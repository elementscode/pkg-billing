import { NotFoundError, test, equal } from "@elements/app";
import { billingOptions, configure } from "./index";
import { PayoutChange, PayoutStatus, PriceInterval, SubscriptionStatus } from "./models";
import {
  changePayoutStatus,
  findPayoutByVendorId,
  listSubscriptionChanges,
  recordPayout,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";

const STARTED = new Date("2026-09-01T00:00:00Z");
const UPGRADED = new Date("2026-10-10T00:00:00Z");
const CANCELED = new Date("2026-11-20T00:00:00Z");

/** A product with a 50.00 monthly and a 480.00 yearly price, and a customer. */
function teamPlan() {
  const product = upsertProduct({ name: "Team" });
  const monthly = upsertPrice({ productId: product.id, amountCents: 5000, interval: PriceInterval.Month });
  const yearly = upsertPrice({ productId: product.id, amountCents: 48000, interval: PriceInterval.Year });
  const ada = upsertCustomer({ email: "ada@example.com" });

  return { monthly, yearly, ada };
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("billing history", () => {
  test("billingOptions is exported and returns the options with their defaults", () => {
    configure();

    equal(billingOptions().currency, "USD");

    configure({ currency: "EUR" });

    equal(billingOptions().currency, "EUR");
  });

  test("a new subscription has one row of history, at its start, with its price as it is then", async () => {
    configure();

    const { monthly, ada } = teamPlan();

    const subscription = await upsertSubscription({
      customerId: ada.id,
      priceId: monthly.id,
      status: SubscriptionStatus.Trialing,
      startedAt: STARTED,
      quantity: 2,
    });

    const history = listSubscriptionChanges({ subscriptionId: subscription.id });

    equal(history.length, 1);
    equal(history[0].occurredAt, STARTED);
    equal(history[0].status, SubscriptionStatus.Trialing);
    equal(history[0].amountCents, 5000);
    equal(history[0].interval, PriceInterval.Month);
    equal(history[0].currency, "USD");
    equal(history[0].quantity, 2);
  });

  test("a change of status, price or quantity adds a row, and a write that changes none of them adds none", async () => {
    configure();

    const { monthly, yearly, ada } = teamPlan();
    const named = { customerId: ada.id, vendor: "testpay", vendorId: "sub_1" };

    const subscription = await upsertSubscription({ ...named, priceId: monthly.id, status: SubscriptionStatus.Active, startedAt: STARTED });

    // The same terms again, and a change of a date only: no row.
    await upsertSubscription({ ...named, priceId: monthly.id, status: SubscriptionStatus.Active });
    await upsertSubscription({ ...named, status: SubscriptionStatus.Active, currentPeriodEndsAt: UPGRADED });

    equal(listSubscriptionChanges({ subscriptionId: subscription.id }).length, 1);

    await upsertSubscription({ ...named, priceId: yearly.id, status: SubscriptionStatus.Active, quantity: 3, changedAt: UPGRADED });
    await upsertSubscription({ ...named, status: SubscriptionStatus.Canceled, changedAt: CANCELED });

    const history = listSubscriptionChanges({ subscriptionId: subscription.id });

    equal(history.map((row) => row.occurredAt), [STARTED, UPGRADED, CANCELED]);
    equal(history.map((row) => row.status), [SubscriptionStatus.Active, SubscriptionStatus.Active, SubscriptionStatus.Canceled]);
    equal(history.map((row) => row.amountCents), [5000, 48000, 48000]);
    equal(history.map((row) => row.interval), [PriceInterval.Month, PriceInterval.Year, PriceInterval.Year]);
    equal(history.map((row) => row.quantity), [1, 3, 3]);
  });

  test("a row of history keeps the price it was written with when the price row changes later", async () => {
    configure();

    const { monthly, ada } = teamPlan();
    const subscription = await upsertSubscription({ customerId: ada.id, priceId: monthly.id, status: SubscriptionStatus.Active, startedAt: STARTED });

    upsertPrice({ id: monthly.id, productId: monthly.productId, amountCents: 9000 });

    equal(listSubscriptionChanges({ subscriptionId: subscription.id })[0].amountCents, 5000);
  });

  test("a subscription with no price has a row with no amount, interval or currency", async () => {
    configure();

    const ada = upsertCustomer({ email: "ada@example.com" });
    const subscription = await upsertSubscription({ customerId: ada.id, status: SubscriptionStatus.Incomplete });
    const history = listSubscriptionChanges({ subscriptionId: subscription.id });

    equal(history.length, 1);
    equal(history[0].amountCents, null);
    equal(history[0].interval, null);
    equal(history[0].currency, null);
    equal(history[0].quantity, 1);
  });

  test("listSubscriptionChanges keeps the rows from a moment and before another, the oldest first", async () => {
    configure();

    const { monthly, ada } = teamPlan();
    const one = await upsertSubscription({ customerId: ada.id, priceId: monthly.id, status: SubscriptionStatus.Active, startedAt: STARTED });
    const two = await upsertSubscription({ customerId: ada.id, priceId: monthly.id, status: SubscriptionStatus.Active, startedAt: UPGRADED });

    await upsertSubscription({ id: one.id, customerId: ada.id, status: SubscriptionStatus.Canceled, changedAt: CANCELED });

    const mine = (rows: { subscriptionId: string }[]) => rows.filter((row) => row.subscriptionId === one.id || row.subscriptionId === two.id);

    equal(mine(listSubscriptionChanges()).map((row) => row.subscriptionId), [one.id, two.id, one.id]);
    equal(mine(listSubscriptionChanges({ from: UPGRADED })).length, 2);
    equal(mine(listSubscriptionChanges({ from: UPGRADED, until: CANCELED })).map((row) => row.subscriptionId), [two.id]);
    equal(mine(listSubscriptionChanges({ until: UPGRADED })).map((row) => row.subscriptionId), [one.id]);
  });

  test("changePayoutStatus changes the status and calls onPayoutChanged once with the status before", async () => {
    const changes: PayoutChange[] = [];

    configure({}, {
      onPayoutChanged: async (change) => {
        await Promise.resolve();

        changes.push(change);
      },
    });

    const payout = (await recordPayout({ vendor: "testpay", vendorId: "po_1", amountCents: 4825, status: PayoutStatus.InTransit })).record;
    const failed = await changePayoutStatus(payout.id, PayoutStatus.Failed);

    equal(failed.status, PayoutStatus.Failed);
    equal(findPayoutByVendorId("testpay", "po_1")?.status, PayoutStatus.Failed);
    equal(changes.length, 1);
    equal(changes[0].previousStatus, PayoutStatus.InTransit);
    equal(changes[0].payout.status, PayoutStatus.Failed);
    equal(changes[0].payout.amountCents, 4825);

    // The same status again changes nothing and calls no hook.
    await changePayoutStatus(payout.id, PayoutStatus.Failed);

    equal(changes.length, 1);
  });

  test("the error of an onPayoutChanged that throws reaches the caller", async () => {
    configure({}, { onPayoutChanged: () => { throw new Error("the ledger refused the reversal"); } });

    const payout = (await recordPayout({ vendor: "testpay", vendorId: "po_2", amountCents: 100, status: PayoutStatus.InTransit })).record;
    let message = "";

    try {
      await changePayoutStatus(payout.id, PayoutStatus.Failed);
    } catch (error) {
      message = (error as Error).message;
    }

    equal(message, "the ledger refused the reversal");
  });

  test("changePayoutStatus throws a not-found error for an id no payout has", async () => {
    configure();

    let thrown: unknown;

    try {
      await changePayoutStatus("019b0000-0000-7000-8000-000000000000", PayoutStatus.Paid);
    } catch (error) {
      thrown = error;
    }

    equal(thrown instanceof NotFoundError, true);
  });
});
