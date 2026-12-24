import { AppError, ForbiddenError, ValidationError, db, isDeployMachine } from "@elements/app";
import { hasVendor } from "./configure";
import { intervalName } from "./format";
import { CheckoutRequest, Recorded, Subscription, SubscriptionStatus, TEST_VENDOR, nextPeriodEnd } from "./models";
import {
  currentPlan,
  findPlanForSale,
  findSubscription,
  recordPayment,
  trialDaysFor,
  upsertCustomer,
  upsertSubscription,
} from "./services";

/**
 * Billing's test checkout: what stands in for a payment vendor while an app
 * has none, so a person subscribes from end to end with no key and no card.
 * It writes through the functions a vendor package calls, with "test" as
 * the vendor of the subscription and of each payment, so the same history
 * rows are written and the same hooks are called as for a card payment.
 */

/**
 * The app has no payment vendor and runs on a deploy machine, where the
 * test checkout is closed. `startCheckout` throws it, so a deployed app
 * never gives a paid plan away.
 */
export class NoPaymentProviderError extends AppError {
  readonly safe = true;
  readonly statusCode = 503;

  constructor() {
    super("No payment provider is set up, so a plan cannot be bought yet.");
    this.name = "NoPaymentProviderError";
  }
}

/**
 * Whether the test checkout takes payments: the app passed no `checkout`
 * hook, and it runs on a development machine. On a deploy machine it is
 * closed whatever the environment is named.
 *
 * @server
 */
export function testCheckoutOpen(): boolean {
  return !hasVendor() && !isDeployMachine();
}

/**
 * The vendorId of the test payment for the period of a subscription that
 * starts at a moment. One period has one id, so a payment recorded twice,
 * by two presses of Pay or by two runs of the renewal, is kept once.
 */
export function testPaymentId(subscription: Subscription, periodStartsAt: Date): string {
  return `${subscription.vendorId}_${periodStartsAt.toISOString()}`;
}

/* A new id for a test subscription, such as "test_019b...". */
function newTestId(): string {
  const row = db.query<{ id: string }>`
    select uuidGenerateV7()::text as id
  `.firstOrThrow();

  return `${TEST_VENDOR}_${row.id}`;
}

/**
 * Records a paid test checkout, as a vendor's webhook records a finished
 * checkout: the user's customer, an active subscription to the price whose
 * first period starts at `now`, and the payment of that period. The
 * subscription and the payment have the vendor "test", and the payment has
 * no fee. `onSubscriptionChanged`, `onPlanChanged` and `onPaid` are called
 * in the same transaction, so a hook that throws leaves nothing.
 *
 * For a product with trialDays the subscription starts trialing instead,
 * with its trial ending that many days after `now`, and no payment is
 * recorded: renewTestSubscriptions records the first one when the trial
 * ends. The trial is the one trialDaysFor answers, so a user who has had a
 * trial of the product gets none.
 *
 * A user who has a plan is returned that plan's subscription with `isNew`
 * false and nothing is written, so two presses of Pay make one
 * subscription and one payment. A price that is not sold throws a
 * ValidationError. It throws a ForbiddenError when the test checkout is
 * closed: with a `checkout` hook, and on a deploy machine.
 *
 * @server
 */
export async function recordTestCheckout(
  request: Omit<CheckoutRequest, "trialDays">,
  now: Date = new Date(),
): Promise<Recorded<Subscription>> {
  if (!testCheckoutOpen()) {
    throw new ForbiddenError();
  }

  const plan = findPlanForSale(request.priceId);

  if (!plan) {
    throw new ValidationError("That price is no longer sold.");
  }

  if (!Number.isSafeInteger(request.quantity) || request.quantity < 1) {
    throw new ValidationError("A subscription is for one or more.");
  }

  return await db.tx(async () => {
    // Finding the customer by their user locks the user until the
    // transaction ends, so a second press of Pay waits here and then finds
    // the plan the first one made.
    const customer = upsertCustomer({ userId: request.userId, email: request.email });
    const has = await currentPlan(request.userId);

    if (has) {
      return { record: findSubscription(has.subscriptionId), isNew: false };
    }

    const trialDays = trialDaysFor(request.userId, plan);

    // With a trial the subscription starts trialing and nothing is paid:
    // the renewal records the first payment when the trial ends.
    if (trialDays !== null) {
      const trialEndsAt = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);

      const trial = await upsertSubscription({
        customerId: customer.id,
        priceId: plan.priceId,
        status: SubscriptionStatus.Trialing,
        startedAt: now,
        trialEndsAt,
        currentPeriodEndsAt: trialEndsAt,
        quantity: request.quantity,
        vendor: TEST_VENDOR,
        vendorId: newTestId(),
      });

      return { record: trial, isNew: true };
    }

    const subscription = await upsertSubscription({
      customerId: customer.id,
      priceId: plan.priceId,
      status: SubscriptionStatus.Active,
      startedAt: now,
      currentPeriodEndsAt: nextPeriodEnd(now, plan.interval),
      quantity: request.quantity,
      vendor: TEST_VENDOR,
      vendorId: newTestId(),
    });

    await recordPayment({
      vendor: TEST_VENDOR,
      vendorId: testPaymentId(subscription, now),
      subscriptionId: subscription.id,
      occurredAt: now,
      grossCents: plan.amountCents * request.quantity,
      currency: plan.currency,
      description: `${plan.name}, ${intervalName(plan.interval)}`,
    });

    return { record: subscription, isNew: true };
  });
}
