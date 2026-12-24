import { ForbiddenError, NotFoundError, ValidationError, isDeployMachine } from "@elements/app";
import { authorizeOwn, currentEmail, hasVendor, vendorCheckout, vendorManage } from "./configure";
import { CheckoutStart, Plan, isOwnRecord } from "./models";
import {
  cancelSubscriptionRecord,
  changeSubscriptionPlan,
  currentPlan,
  findPlanForSale,
  quantityOf,
  resumeSubscriptionRecord,
  trialDaysFor,
} from "./services";
import { NoPaymentProviderError, recordTestCheckout, testCheckoutOpen } from "./test-checkout";

/**
 * What a customer does with their own subscription, from the subscribe,
 * test checkout and subscription pages. Each function calls the app's
 * `authorize` hook with `BillingAction.ManageOwnSubscription` first, and
 * takes the user from the app's `currentUserId` hook. None takes the id of
 * a customer or a subscription, so a customer reaches no subscription but
 * their own.
 */

/* The user's plan, which a change needs. */
async function planOfUser(userId: string): Promise<Plan> {
  const plan = await currentPlan(userId);

  if (!plan) {
    throw new NotFoundError();
  }

  return plan;
}

/* Refuses a subscription a vendor bills: billing's record is not where it changes. */
function requireOwnRecord(plan: Plan): void {
  if (!isOwnRecord(plan.vendor)) {
    throw new ValidationError("This subscription is billed by the payment provider, and is changed there.");
  }
}

/*
 * Refuses a change that would give a customer something they have not paid
 * for. A subscription in billing's own record is charged by nobody: it is a
 * test subscription, or one staff gave or invoice. A move to another price
 * or quantity, and a resume after a cancel, deliver a plan through
 * `onPlanChanged` with no payment. So a customer makes those two changes
 * only while the test checkout is open, on a development machine with no
 * payment vendor. Anywhere else staff make them, with
 * `changeSubscriptionPlan` and `resumeSubscription`.
 */
function requireTestCheckout(): void {
  if (!testCheckoutOpen()) {
    throw new ForbiddenError();
  }
}

/**
 * Starts a checkout of a price for the signed-in user. With a `checkout`
 * hook it returns the address of the vendor's checkout the hook answered.
 * With none it returns null, and the subscribe page opens the test checkout
 * page. On a deploy machine with no hook it throws a
 * NoPaymentProviderError. A user who has a plan is refused with a
 * ValidationError, so nobody gets a second subscription, and so is a price
 * that is not sold. It writes nothing itself.
 *
 * @rpc
 */
export async function startCheckout(priceId: string, quantity: number = 1): Promise<CheckoutStart> {
  const userId = authorizeOwn();
  const plan = findPlanForSale(String(priceId));

  if (!plan) {
    throw new ValidationError("That price is no longer sold.");
  }

  if (await currentPlan(userId)) {
    throw new ValidationError("You already have a plan. Switch plans instead.");
  }

  if (hasVendor()) {
    const vendorUrl = vendorCheckout({
      userId,
      email: currentEmail(),
      priceId: plan.priceId,
      quantity: quantityOf(quantity),
      trialDays: trialDaysFor(userId, plan),
    });

    return { vendorUrl };
  }

  if (isDeployMachine()) {
    throw new NoPaymentProviderError();
  }

  return { vendorUrl: null };
}

/**
 * The Pay button of the test checkout page: records the subscription and
 * its first payment for the signed-in user through recordTestCheckout, and
 * returns the user's plan. A second press returns the same plan and writes
 * nothing. It throws a ForbiddenError when the test checkout is closed.
 *
 * @rpc
 */
export async function payTestCheckout(priceId: string, quantity: number = 1): Promise<Plan | null> {
  const userId = authorizeOwn();

  await recordTestCheckout({
    userId,
    email: currentEmail(),
    priceId: String(priceId),
    quantity: quantityOf(quantity),
  });

  return await currentPlan(userId);
}

/**
 * Moves the signed-in user's subscription to another price or quantity
 * through changeSubscriptionPlan, and returns their plan. A subscription a
 * vendor bills is refused with a ValidationError: it is changed at the
 * vendor. When the test checkout is closed it throws a ForbiddenError,
 * because the move charges nothing.
 *
 * @rpc
 */
export async function switchPlan(priceId: string, quantity: number = 1): Promise<Plan | null> {
  const userId = authorizeOwn();
  const plan = await planOfUser(userId);

  requireOwnRecord(plan);
  requireTestCheckout();

  await changeSubscriptionPlan(plan.subscriptionId, String(priceId), quantityOf(quantity));

  return await currentPlan(userId);
}

/**
 * Cancels the signed-in user's subscription at the end of the period that
 * is paid for, as `cancelSubscription(id, { at: "periodEnd" })` does, and
 * returns their plan, which runs until then. A subscription with no period
 * ends at once. A subscription a vendor bills is refused with a
 * ValidationError: it is canceled at the vendor.
 *
 * @rpc
 */
export async function cancelOwnSubscription(): Promise<Plan | null> {
  const userId = authorizeOwn();
  const plan = await planOfUser(userId);

  requireOwnRecord(plan);

  await cancelSubscriptionRecord(plan.subscriptionId, { at: plan.currentPeriodEndsAt ? "periodEnd" : "now" });

  return await currentPlan(userId);
}

/**
 * Undoes the signed-in user's cancel, as `resumeSubscription(id)` does, and
 * returns their plan, which renews again. A subscription a vendor bills is
 * refused with a ValidationError. When the test checkout is closed it
 * throws a ForbiddenError, because the plan would run on with no payment.
 *
 * @rpc
 */
export async function resumeOwnSubscription(): Promise<Plan | null> {
  const userId = authorizeOwn();
  const plan = await planOfUser(userId);

  requireOwnRecord(plan);
  requireTestCheckout();

  await resumeSubscriptionRecord(plan.subscriptionId);

  return await currentPlan(userId);
}

/**
 * The address of the signed-in user's page at the vendor, from the app's
 * `manageUrl` hook, or null when the app passed none or the vendor has no
 * page for the user. The subscription page asks for it when its button is
 * pressed, because a vendor's address opens once.
 *
 * @rpc
 */
export async function manageAtVendor(): Promise<string | null> {
  const userId = authorizeOwn();

  return vendorManage(userId);
}
