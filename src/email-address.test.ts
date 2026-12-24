import { equal, session, test } from "@elements/app";
import { configure } from "./configure";
import { EMAIL_MAX_LENGTH, isEmailAddress } from "./email-address";
import { PriceInterval } from "./models";
import { customerFor, findCustomer, upsertCustomer, upsertPrice, upsertProduct } from "./services";
import { payTestCheckout } from "./subscribe";

const U1 = "019b0000-0000-7000-8000-0000000000b1";

/* Text that a mail program or a vendor would read as more than one address, or as a header. */
const NOT_ONE_ADDRESS = [
  "a@x.test, b@evil.test",
  "a@x.test;b@evil.test",
  "a@x.test\nBcc: b@evil.test",
  "a@x.test\r\nBcc: b@evil.test",
  "Ada <a@x.test>",
  "<a@x.test>",
  "a@x.test b@evil.test",
  "a@x.test\tb@evil.test",
  "a@x.test\u00a0",
  "a@x.test\u2028b@evil.test",
  "group: a@x.test;",
  "a(b@evil.test)@x.test",
  "\"a b\"@x.test",
  "a@@x.test",
  "a@b@x.test",
  "@x.test",
  "a@",
  "a@x",
  "a@.test",
  "a@x.",
  "",
  " ",
];

test("one email address", () => {
  test("isEmailAddress accepts one mailbox and refuses a list, a name with an address and a line break", () => {
    equal(isEmailAddress("ada@example.com"), true);
    equal(isEmailAddress("ada.lovelace+billing@mail.example.co.uk"), true);

    for (const text of NOT_ONE_ADDRESS) {
      equal([text, isEmailAddress(text)], [text, false]);
    }

    equal(isEmailAddress(null), false);
    equal(isEmailAddress(undefined), false);
    equal(isEmailAddress(42), false);
  });

  test("an address is at most 254 characters", () => {
    const domain = "@example.com";

    equal(isEmailAddress("a".repeat(EMAIL_MAX_LENGTH - domain.length) + domain), true);
    equal(isEmailAddress("a".repeat(EMAIL_MAX_LENGTH - domain.length + 1) + domain), false);
  });

  test("hostile text of 200,000 characters is refused at once", () => {
    const started = Date.now();

    equal(isEmailAddress("a@" + ".".repeat(200000) + "@"), false);
    equal(isEmailAddress("a".repeat(200000)), false);
    equal(isEmailAddress("a@" + "b.".repeat(100000)), false);
    equal(Date.now() - started < 100, true);
  });

  test("upsertCustomer stores no text that is not one address, on a new row and on a row that has one", () => {
    for (const text of ["a@x.test, b@evil.test", "a@x.test\nBcc: b@evil.test"]) {
      equal(upsertCustomer({ name: "Ada", email: text }).email, null);
    }

    const ada = upsertCustomer({ name: "Ada", email: "ada@example.com" });

    equal(ada.email, "ada@example.com");
    equal(upsertCustomer({ id: ada.id, email: "a@x.test, b@evil.test" }).email, "ada@example.com");
    equal(findCustomer(ada.id).email, "ada@example.com");
  });

  test("the test checkout stores no address when the app's currentUserEmail hook answers a list", async () => {
    const team = upsertProduct({ name: "Team" });
    const price = upsertPrice({ productId: team.id, amountCents: 5000, interval: PriceInterval.Month });

    for (const text of ["a@x.test, b@evil.test", "a@x.test\nBcc: b@evil.test"]) {
      const user = text.includes(",") ? U1 : "019b0000-0000-7000-8000-0000000000b2";

      session.login(user);
      configure({}, { authorize: () => true, currentUserId: () => user, currentUserEmail: () => text });

      await payTestCheckout(price.id);

      equal(customerFor(user)?.email, null);
    }
  });
});
