import { db } from "@elements/app";
import { intervalName } from "./format";
import { SubscriptionStatus, TEST_VENDOR, nextPeriodEnd } from "./models";
import { findPrice, findProduct, lockSubscription, recordPayment, upsertSubscription } from "./services";
import { testCheckoutOpen, testPaymentId } from "./test-checkout";

/**
 * How many test subscriptions one run changed. renewed is the periods that
 * were paid for, converted is the trials that became paid, and ended is the
 * subscriptions canceled at their period's end that reached it.
 */
export interface RenewalCounts {
  renewed: number;
  converted: number;
  ended: number;
}

/* What one step did to a subscription, or null when nothing was due. */
type Step = keyof RenewalCounts | null;

/*
 * Takes one test subscription one step forward, in its own transaction: it
 * ends, its trial becomes paid, or its next period is paid for. The row is
 * locked first, as a cancel locks it, so a cancel at the same moment waits
 * for the step or the step waits for the cancel, and the step reads the row
 * again after the lock. Nothing is due for a subscription a vendor bills,
 * one that is not running, or one with no price.
 */
async function step(id: string, now: Date): Promise<Step> {
  return await db.tx(async () => {
    const stored = lockSubscription(id);
    const trialing = stored.status === SubscriptionStatus.Trialing;

    if (stored.vendor !== TEST_VENDOR || (!trialing && stored.status !== SubscriptionStatus.Active)) {
      return null;
    }

    // A cancel at the period's end set endedAt. Once it passes, the
    // subscription is canceled, and its history says so from that moment.
    if (stored.endedAt !== null && stored.endedAt.getTime() <= now.getTime()) {
      await upsertSubscription({
        id: stored.id,
        customerId: stored.customerId,
        status: SubscriptionStatus.Canceled,
        changedAt: stored.endedAt,
      });

      return "ended";
    }

    const dueAt = trialing ? stored.trialEndsAt ?? stored.currentPeriodEndsAt : stored.currentPeriodEndsAt;

    if (stored.priceId === null || dueAt === null || dueAt.getTime() > now.getTime()) {
      return null;
    }

    const price = findPrice(stored.priceId);

    if (price.interval === null) {
      return null;
    }

    // The day of the month the subscription renews on: the day its first
    // paid period began.
    const anchorDay = (stored.trialEndsAt ?? stored.startedAt).getUTCDate();

    const renewed = await upsertSubscription({
      id: stored.id,
      customerId: stored.customerId,
      status: SubscriptionStatus.Active,
      currentPeriodEndsAt: nextPeriodEnd(dueAt, price.interval, anchorDay),
      changedAt: dueAt,
    });

    const grossCents = price.amountCents * stored.quantity;

    if (grossCents > 0) {
      await recordPayment({
        vendor: TEST_VENDOR,
        vendorId: testPaymentId(renewed, dueAt),
        subscriptionId: renewed.id,
        occurredAt: dueAt,
        grossCents,
        currency: price.currency,
        description: `${findProduct(price.productId).name}, ${intervalName(price.interval)}`,
      });
    }

    return trialing ? "converted" : "renewed";
  });
}

/**
 * Renews the subscriptions billing's test checkout bills, as of `now`, and
 * returns how many it changed. For each subscription whose vendor is
 * "test":
 *
 * - One whose paid period has ended is paid for the next period: a payment
 *   is recorded at the moment the period ended, and currentPeriodEndsAt
 *   moves on by the price's interval.
 * - One whose trial has ended becomes active, and its first period is paid
 *   for.
 * - One that was canceled at its period's end and has reached that end
 *   becomes canceled, so `onPlanChanged` is called with no current plan.
 *
 * Every write goes through upsertSubscription and recordPayment, so the
 * history rows and the `onSubscriptionChanged`, `onPlanChanged` and
 * `onPaid` hooks are theirs. Each subscription is changed in its own
 * transaction. A subscription that missed several periods is paid for each
 * of them. Running it again at the same `now` changes nothing: a period is
 * paid for once.
 *
 * It does nothing while the test checkout is closed: with a `checkout`
 * hook, and on a deploy machine. A subscription with another vendor, or
 * with none, is never renewed here. When a hook throws for a subscription,
 * that subscription is left as it was, the others are still renewed, and
 * the first error is thrown at the end.
 *
 * @server
 */
export async function renewTestSubscriptions(now: Date = new Date()): Promise<RenewalCounts> {
  const counts: RenewalCounts = { renewed: 0, converted: 0, ended: 0 };

  if (!testCheckoutOpen()) {
    return counts;
  }

  const due = db.query<{ id: string }>`
    select id
    from billing.subscriptions
    where vendor = ${TEST_VENDOR}
      and status in (${SubscriptionStatus.Trialing}, ${SubscriptionStatus.Active})
      and (
        endedAt <= ${now}
        or currentPeriodEndsAt <= ${now}
        or (status = ${SubscriptionStatus.Trialing} and trialEndsAt <= ${now})
      )
    order by id
  `.all();

  let failure: unknown = null;

  for (const subscription of due) {
    try {
      let did = await step(subscription.id, now);

      while (did !== null) {
        counts[did] += 1;
        did = await step(subscription.id, now);
      }
    } catch (error) {
      failure = failure ?? error;
    }
  }

  if (failure !== null) {
    throw failure;
  }

  return counts;
}
