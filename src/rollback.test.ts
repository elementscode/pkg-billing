/**
 * These tests commit for real, because they prove a rollback: inside a
 * test's own transaction, `db.tx()` joins it and a caught throw rolls
 * nothing back. Every row they commit has the vendor "rollbacktest", and
 * each test removes what it wrote.
 *
 * @test tx=false
 */
import { test, equal, db } from "@elements/app";
import { configure } from "./configure";
import { PaymentState } from "./models";
import { findPaymentByVendorId, findRefundByVendorId, recordPayment, recordRefund } from "./services";

const VENDOR = "rollbacktest";

const PAID = {
  vendor: VENDOR,
  vendorId: "pay_1",
  grossCents: 5000,
  feeCents: 175,
};

/* A table only this file uses, for a hook to write to. */
function makeHookTable(): void {
  db.query`
    create table if not exists billing.rollbackTestRows (
      note text not null
    )
  `;
}

function hookRows(): number {
  return db.query<{ n: number }>`
    select count(*)::int as n
    from billing.rollbackTestRows
  `.firstOrThrow().n;
}

function writeHookRow(note: string): void {
  db.query`
    insert into billing.rollbackTestRows (
      note
    ) values (
      ${note}
    )
  `;
}

function cleanUp(): void {
  db.query`
    delete from billing.refunds
    where vendor = ${VENDOR}
  `;

  db.query`
    delete from billing.payments
    where vendor = ${VENDOR}
  `;

  db.query`drop table if exists billing.rollbackTestRows`;

  configure();
}

/* The tests are nested in one block so they run one after another: they
   share the hooks that configure() sets. */
test("billing hooks and rollback", () => {
  test("an onPaid that writes a row and then throws leaves neither row", async () => {
    cleanUp();
    makeHookTable();

    configure({}, {
      onPaid: (payment) => {
        writeHookRow(payment.vendorId);

        throw new Error("the ledger refused the entry");
      },
    });

    let message = "";

    try {
      await recordPayment(PAID);
    } catch (error) {
      message = (error as Error).message;
    }

    equal(message, "the ledger refused the entry");
    equal(findPaymentByVendorId(VENDOR, "pay_1"), undefined);
    equal(hookRows(), 0);

    cleanUp();
  });

  test("an onPaid that returns commits its row with the payment", async () => {
    cleanUp();
    makeHookTable();

    configure({}, { onPaid: (payment) => { writeHookRow(payment.vendorId); } });

    await recordPayment(PAID);

    equal(findPaymentByVendorId(VENDOR, "pay_1")?.netCents, 4825);
    equal(hookRows(), 1);

    cleanUp();
  });

  test("an onRefunded that throws leaves no refund and the payment as it was", async () => {
    cleanUp();

    const payment = (await recordPayment(PAID)).record;

    configure({}, { onRefunded: () => { throw new Error("no"); } });

    try {
      await recordRefund({ vendor: VENDOR, vendorId: "re_1", paymentId: payment.id, amountCents: 5000 });
    } catch {
      // The refund is expected to be refused.
    }

    equal(findRefundByVendorId(VENDOR, "re_1"), undefined);
    equal(findPaymentByVendorId(VENDOR, "pay_1")?.state, PaymentState.Succeeded);

    cleanUp();
  });
});
