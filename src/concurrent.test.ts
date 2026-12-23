/**
 * These tests commit for real, because they run two transactions at the
 * same moment, and a test's own transaction would hold both. Every row
 * they commit has the vendor "concurrenttest", and each test removes what
 * it wrote.
 *
 * @test tx=false
 */
import { test, equal, db } from "@elements/app";
import { configure } from "./configure";
import { Subscription, SubscriptionStatus } from "./models";
import { upsertCustomer, upsertSubscription } from "./services";

const VENDOR = "concurrenttest";

function cleanUp(): void {
  db.query`
    delete from billing.subscriptions
    where vendor = ${VENDOR}
  `;

  db.query`
    delete from billing.customers
    where vendor = ${VENDOR}
  `;

  configure();
}

function subscriptionRows(vendorId: string): number {
  return db.query<{ n: number }>`
    select count(*)::int as n
    from billing.subscriptions
    where vendor = ${VENDOR}
      and vendorId = ${vendorId}
  `.firstOrThrow().n;
}

function customerRows(vendorId: string): number {
  return db.query<{ n: number }>`
    select count(*)::int as n
    from billing.customers
    where vendor = ${VENDOR}
      and vendorId = ${vendorId}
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

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("billing upserts at the same moment", () => {
  test("two upserts of one vendor subscription at the same moment write one row, and neither is refused", async () => {
    cleanUp();

    const changes: Subscription[] = [];

    // The hook waits, as one that posts to a ledger does, so the first
    // transaction is still open when the second looks for the row.
    configure({}, {
      onSubscriptionChanged: async (subscription) => {
        changes.push(subscription);

        await new Promise((done) => setTimeout(done, 150));
      },
    });

    const ada = upsertCustomer({ email: "ada@example.com", vendor: VENDOR, vendorId: "cus_1" });

    const fromWebhook = outcome(upsertSubscription({
      customerId: ada.id,
      status: SubscriptionStatus.Incomplete,
      vendor: VENDOR,
      vendorId: "sub_1",
    }));

    const fromReturnPage = outcome(upsertSubscription({
      customerId: ada.id,
      status: SubscriptionStatus.Active,
      vendor: VENDOR,
      vendorId: "sub_1",
    }));

    const results = [await fromWebhook, await fromReturnPage];

    equal(results.filter((result) => typeof result === "string"), []);
    equal(subscriptionRows("sub_1"), 1);
    equal((results[0] as Subscription).id, (results[1] as Subscription).id);

    // The first call added the row and the second changed its status.
    equal(changes.length, 2);

    cleanUp();
  });

  test("two upserts of one vendor customer at the same moment write one row", async () => {
    cleanUp();

    const one = outcome((async () => upsertCustomer({ email: "bob@example.com", vendor: VENDOR, vendorId: "cus_2" }))());
    const two = outcome((async () => upsertCustomer({ name: "Bob", vendor: VENDOR, vendorId: "cus_2" }))());
    const results = [await one, await two];

    equal(results.filter((result) => typeof result === "string"), []);
    equal(customerRows("cus_2"), 1);

    cleanUp();
  });
});
