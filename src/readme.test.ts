import { AuthError, ForbiddenError, Request, Response, equal, session, test } from "@elements/app";
import { saveProduct } from "./catalog";
import { configure } from "./configure";
import { BillingAction, BillingRequest } from "./models";
import loadMySubscription from "./pages/my-subscription";
import loadOverview from "./pages/overview";
import { cancelOwnSubscription } from "./subscribe";

const REQ = { params: {}, query: {} } as unknown as Request;
const RES = {} as Response;

const FINANCE = "019b0000-0000-7000-8000-0000000000f1";
const CUSTOMER = "019b0000-0000-7000-8000-0000000000f2";
const OTHER = "019b0000-0000-7000-8000-0000000000f3";

/* The roles of each user of the test, by the user's id. A customer has none. */
const ROLES = new Map<string, string[]>([[FINANCE, ["finance"]]]);

/*
 * A stand-in for the two functions of `@elements/auth` the README's
 * example calls, because billing imports no other catalog package. Each
 * reads the signed-in user from the session as auth does: an AuthError
 * with nobody signed in, and a ForbiddenError for a user without every
 * role.
 */
const auth = {
  requireUser(): { id: string; roles: string[] } {
    const id = session.userId();

    return { id, roles: ROLES.get(id) ?? [] };
  },

  requireRoles(roles: string[]): { id: string; roles: string[] } {
    const user = auth.requireUser();

    if (!roles.every((role) => user.roles.includes(role))) {
      throw new ForbiddenError();
    }

    return user;
  },
};

/* The function of the README's Setup section, written here as the README prints it, so the build type checks it. */
export function authorizeBilling(action: BillingAction, about: BillingRequest): boolean {
  switch (action) {
    case BillingAction.Read:
    case BillingAction.Import:
    case BillingAction.ManageCatalog:
    case BillingAction.ManageSubscriptions:
      auth.requireRoles(["finance"]);

      return true;

    case BillingAction.ManageOwnSubscription:
      return auth.requireUser().id === about.userId;

    default:
      return false;
  }
}

/* The configure call of the README's Setup section. */
function configureAsTheReadmeDoes(): void {
  configure({}, {
    authorize: authorizeBilling,
    currentUserId: () => (session.isLoggedIn() ? session.userId() : null),
  });
}

const TEAM = { name: "Team", description: "", features: [], active: true };

/* The class of what the call throws, or null when it throws nothing. */
async function thrownClass(call: () => unknown): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return (error as Error).constructor;
  }

  return null;
}

test("the readme's authorize example", () => {
  test("refuses nobody signed in, on a staff page, a staff function and a customer page", async () => {
    configureAsTheReadmeDoes();

    equal(await thrownClass(() => loadOverview(REQ, RES)), AuthError);
    equal(await thrownClass(() => saveProduct(TEAM)), AuthError);
    equal(await thrownClass(() => loadMySubscription(REQ, RES)), AuthError);
    equal(await thrownClass(() => authorizeBilling(BillingAction.Read, { userId: null })), AuthError);
    equal(await thrownClass(() => authorizeBilling(BillingAction.ManageOwnSubscription, { userId: null })), AuthError);
  });

  test("refuses a signed-in customer every staff action, and allows them their own subscription", async () => {
    configureAsTheReadmeDoes();
    session.login(CUSTOMER);

    equal(await thrownClass(() => loadOverview(REQ, RES)), ForbiddenError);
    equal(await thrownClass(() => saveProduct(TEAM)), ForbiddenError);

    for (const action of [
      BillingAction.Read,
      BillingAction.Import,
      BillingAction.ManageCatalog,
      BillingAction.ManageSubscriptions,
    ]) {
      equal([action, await thrownClass(() => authorizeBilling(action, { userId: null }))], [action, ForbiddenError]);
    }

    equal(await thrownClass(() => loadMySubscription(REQ, RES)), null);
    equal(authorizeBilling(BillingAction.ManageOwnSubscription, { userId: CUSTOMER }), true);
    equal(authorizeBilling(BillingAction.ManageOwnSubscription, { userId: OTHER }), false);
    equal(authorizeBilling(BillingAction.ManageOwnSubscription, { userId: null }), false);

    // The customer has no plan, so the function gets past the hook and finds none.
    equal((await thrownClass(() => cancelOwnSubscription())) === ForbiddenError, false);
  });

  test("allows a user with the finance role the staff pages and functions", async () => {
    configureAsTheReadmeDoes();
    session.login(FINANCE);

    equal(await thrownClass(() => loadOverview(REQ, RES)), null);
    equal(await thrownClass(() => saveProduct(TEAM)), null);
  });

  test("refuses an action it does not name", () => {
    session.login(FINANCE);

    equal(authorizeBilling(99 as BillingAction, { userId: null }), false);
  });
});
