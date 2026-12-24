import { ForbiddenError, db, isDeployMachine } from "@elements/app";
import {
  PayoutStatus,
  PlanChoice,
  PlanForSale,
  PriceInterval,
  SubscriptionStatus,
  TEST_VENDOR,
  nextPeriodEnd,
  planChoices,
} from "./models";
import {
  findCustomerByUserId,
  findSubscriptionByVendorId,
  listPlans,
  planOf,
  recordPayment,
  recordPayout,
  recordRefund,
  upsertCustomer,
  upsertPrice,
  upsertProduct,
  upsertSubscription,
} from "./services";

/**
 * Sample data: a believable history of a subscription business, written
 * through billing's own functions in the order it happened, so every hook
 * the app passed is called as it is for a real business. Nothing here reads
 * Math.random(): the same options give the same history.
 */

/**
 * What `sample` takes. customers is how many customers join over the
 * months, and months is how far back the history starts. today is the day
 * the history ends on, as "2026-12-24": every date is worked out from it.
 * Left out, it is the server's own calendar day. users is the ids of the
 * app's users who become the first customers, so those users can sign in
 * and see a plan. The other customers have no user.
 */
export interface SampleOptions {
  customers?: number;
  months?: number;
  today?: string;
  users?: string[];
}

/** How many rows `sample` wrote. Every count is 0 when the sample is there already. */
export interface SampleCounts {
  products: number;
  prices: number;
  customers: number;
  subscriptions: number;
  payments: number;
  refunds: number;
  payouts: number;
}

const DAY = 24 * 60 * 60 * 1000;

/* The customers, in the order they join. Every name is invented. */
const BUSINESSES = [
  "Harbor Street Bakery",
  "Northgate Dental",
  "Pinecrest Landscaping",
  "Blue Heron Books",
  "Maple Court Veterinary",
  "Ridgeline Cycles",
  "Lantern Hill Coffee",
  "Three Rivers Plumbing",
  "Juniper Yoga Studio",
  "Old Mill Hardware",
  "Saltmarsh Kayak Tours",
  "Cedar Lane Accounting",
  "Brightwater Aquatics",
  "Foxglove Florist",
  "Copper Kettle Catering",
  "Elm Park Physiotherapy",
  "Tidewater Print Shop",
  "Granite Peak Climbing",
  "Willow Bend Daycare",
  "Stonebridge Law Office",
  "Amber Field Brewing",
  "Quarry Road Auto Repair",
  "Starling Music School",
  "Meadowlark Optometry",
  "Ironwood Furniture",
  "Seaglass Pottery",
  "Birchwood Tutoring",
  "Canal Street Tailors",
  "Hollow Oak Farm Supply",
  "Summit View Roofing",
];

/* The catalog `sample` adds to an app that sells no plan yet. */
const CATALOG = [
  {
    name: "Starter",
    description: "For one person getting started.",
    features: ["One workspace", "Email support"],
    trialDays: null,
    monthCents: 2900,
    yearCents: 29000,
  },
  {
    name: "Team",
    description: "For a team that works together every day.",
    features: ["Everything in Starter", "Shared workspaces", "Roles and approvals"],
    trialDays: 14,
    monthCents: 9900,
    yearCents: 99000,
  },
  {
    name: "Business",
    description: "For a company with several teams and one bill.",
    features: ["Everything in Team", "Single sign-on", "A named contact for support"],
    trialDays: null,
    monthCents: 29900,
    yearCents: 299000,
  },
];

/** One thing that happened, in the plan of the sample. */
export type SampleEvent =
  | { kind: "start"; at: Date; customer: number; price: PlanForSale; quantity: number; trialEndsAt: Date | null; periodEndsAt: Date }
  | { kind: "change"; at: Date; customer: number; status: SubscriptionStatus; price?: PlanForSale; periodEndsAt?: Date; canceledAt?: Date; endedAt?: Date }
  | { kind: "payment"; at: Date; customer: number; number: number; cents: number; description: string }
  | { kind: "refund"; at: Date; customer: number; number: number; cents: number }
  | { kind: "payout"; at: Date; cents: number; arrivalOn: string; status: PayoutStatus };

/* The day of a time, as "2026-12-24". */
function dayOf(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/* The server's own calendar day, as "2026-12-24". */
function localDay(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");

  return `${now.getFullYear()}-${month}-${String(now.getDate()).padStart(2, "0")}`;
}

/* The price a customer subscribes to: the choice's yearly one when it is asked for and exists. */
function priceOf(choice: PlanChoice, yearly: boolean): PlanForSale {
  const price = yearly ? choice.yearly ?? choice.monthly : choice.monthly ?? choice.yearly;

  return price as PlanForSale;
}

function described(price: PlanForSale): string {
  return `${price.name}, per ${price.interval}`;
}

/**
 * The history of the sample as plain data, in the order it happened: each
 * customer's subscription from the day they join to `today`, with its
 * renewals, a few upgrades, downgrades, cancels, failed payments and
 * refunds, and a payout each week. It reads no clock and no database, so
 * the same arguments give the same events. `choices` is the products that
 * are sold, the lowest price first.
 */
export function samplePlan(choices: PlanChoice[], customers: number, months: number, today: string): SampleEvent[] {
  const events: SampleEvent[] = [];
  const end = new Date(`${today}T00:00:00Z`);
  const begin = new Date(end);

  begin.setUTCMonth(begin.getUTCMonth() - months);

  const span = Math.floor((end.getTime() - begin.getTime()) / DAY);
  const withTrial = choices.findIndex((choice) => priceOf(choice, false).trialDays !== null);
  const inTrialNow = Math.min(4, Math.floor(customers / 5));

  for (let i = 0; i < customers; i += 1) {
    // A time of day of the customer's own, so no two events share a moment.
    const minutes = (i + 1) * 60 * 1000;
    const at = (time: number) => new Date(time + minutes);
    const recent = i >= customers - inTrialNow;

    // More customers join in the later months than in the first ones. The
    // last few joined days ago, and are in a trial today when a product has one.
    let joinTime = begin.getTime() + Math.floor(span * ((i + 0.5) / customers) ** 0.85) * DAY;
    let choiceAt = Math.min([0, 1, 0, 1, 2, 0, 1, 1, 0, 2][i % 10], choices.length - 1);

    if (recent) {
      joinTime = end.getTime() - (2 + 3 * (customers - 1 - i)) * DAY;
      choiceAt = withTrial === -1 ? choiceAt : withTrial;
    }

    // One customer's payment failed yesterday: their renewal day is moved
    // to the day before `today`.
    const failingNow = i === 5 && !recent;

    if (failingNow) {
      const joined = new Date(joinTime);
      const yesterday = new Date(end.getTime() - DAY);

      joined.setUTCDate(Math.min(yesterday.getUTCDate(), 28));
      joinTime = joined.getTime();
    }

    let price = priceOf(choices[choiceAt], i % 5 === 4 && !failingNow);
    const quantity = choiceAt === 0 ? 1 : 1 + ((i * 5) % 4);
    const trialDays = price.trialDays;
    const joinedAt = at(joinTime);
    const anchor = trialDays === null ? joinedAt : at(joinTime + trialDays * DAY);
    let periodEndsAt = trialDays === null ? nextPeriodEnd(joinedAt, price.interval) : anchor;
    let payments = 0;
    let firstPaidAt: Date | null = null;
    let firstCents = 0;

    const pay = (when: Date) => {
      payments += 1;

      if (payments === 1) {
        firstPaidAt = when;
        firstCents = price.amountCents * quantity;
      }

      events.push({ kind: "payment", at: when, customer: i, number: payments, cents: price.amountCents * quantity, description: described(price) });
    };

    events.push({ kind: "start", at: joinedAt, customer: i, price, quantity, trialEndsAt: trialDays === null ? null : anchor, periodEndsAt });

    if (trialDays === null) {
      pay(joinedAt);
    }

    let renewals = 0;
    let over = false;

    while (!over && periodEndsAt.getTime() <= end.getTime()) {
      const dueAt = periodEndsAt;
      const next = nextPeriodEnd(dueAt, price.interval, anchor.getUTCDate());

      // The end of a trial is the first payment, and is not counted as a renewal.
      const converting = trialDays !== null && payments === 0;

      if (!converting) {
        renewals += 1;
      }

      if (!converting && i % 6 === 3 && renewals === 2 + (i % 3)) {
        // Canceled ten days before the period's end, and over at that end.
        const askedAt = new Date(dueAt.getTime() - 10 * DAY);

        events.push({ kind: "change", at: askedAt, customer: i, status: SubscriptionStatus.Active, canceledAt: askedAt, endedAt: dueAt });
        events.push({ kind: "change", at: dueAt, customer: i, status: SubscriptionStatus.Canceled });
        over = true;
      } else if (!converting && ((i % 8 === 6 && renewals === 2) || (failingNow && next.getTime() > end.getTime()))) {
        // The payment failed, and went through three days later. The one
        // that failed last is still waiting on `today`.
        const paidAt = new Date(dueAt.getTime() + 3 * DAY);

        events.push({ kind: "change", at: dueAt, customer: i, status: SubscriptionStatus.PastDue });

        if (failingNow || paidAt.getTime() > end.getTime()) {
          over = true;
        } else {
          pay(paidAt);
          events.push({ kind: "change", at: paidAt, customer: i, status: SubscriptionStatus.Active, periodEndsAt: next });
        }
      } else {
        pay(dueAt);
        events.push({ kind: "change", at: dueAt, customer: i, status: SubscriptionStatus.Active, periodEndsAt: next });
      }

      periodEndsAt = next;

      // An upgrade or a downgrade twelve days into a period: the next renewal charges the new price.
      const movedAt = new Date(dueAt.getTime() + 12 * DAY);
      const up = i % 7 === 2 && renewals === 2 && choiceAt + 1 < choices.length;
      const down = i % 11 === 1 && renewals === 3 && choiceAt > 0;

      if (!over && (up || down) && movedAt.getTime() <= end.getTime()) {
        choiceAt += up ? 1 : -1;
        price = priceOf(choices[choiceAt], price.interval === PriceInterval.Year);
        events.push({ kind: "change", at: movedAt, customer: i, status: SubscriptionStatus.Active, price });
      }
    }

    // A third of the first payment goes back to one customer in ten, six days after it.
    const paidAt = firstPaidAt as Date | null;
    const refundAt = paidAt === null ? null : new Date(paidAt.getTime() + 6 * DAY);

    if (i % 10 === 1 && refundAt !== null && refundAt.getTime() <= end.getTime()) {
      events.push({ kind: "refund", at: refundAt, customer: i, number: 1, cents: Math.round(firstCents / 3) });
    }

    // One customer asked three days ago to cancel at the end of the period that is paid for.
    const askedAt = new Date(end.getTime() - 3 * DAY + minutes);

    if (i === 10 && !over && !recent && askedAt.getTime() > joinedAt.getTime()) {
      events.push({ kind: "change", at: askedAt, customer: i, status: SubscriptionStatus.Active, canceledAt: askedAt, endedAt: periodEndsAt });
    }
  }

  // One customer was refunded in full the day after their second payment, and left.
  const second = events.find((event) => event.kind === "payment" && event.customer === 7 && event.number === 2);

  if (second && second.kind === "payment" && second.at.getTime() + DAY <= end.getTime()) {
    const leftAt = new Date(second.at.getTime() + DAY);

    for (let at = events.length - 1; at >= 0; at -= 1) {
      const event = events[at];

      if (event.kind !== "payout" && event.customer === 7 && event.at.getTime() > leftAt.getTime()) {
        events.splice(at, 1);
      }
    }

    events.push({ kind: "refund", at: leftAt, customer: 7, number: 2, cents: second.cents });
    events.push({ kind: "change", at: leftAt, customer: 7, status: SubscriptionStatus.Canceled, canceledAt: leftAt, endedAt: leftAt });
  }

  // A payout each week of what the week took in, less what it refunded.
  // The newest is sent on `today` and arrives two days later, so it is on its way.
  // A week that refunded more than it took in sends nothing, and the next
  // payout is less by what is owed.
  const weeks = Math.ceil((end.getTime() - begin.getTime()) / (7 * DAY));
  let cents = 0;

  for (let week = weeks - 1; week >= 0; week -= 1) {
    const time = end.getTime() - week * 7 * DAY;

    for (const event of events) {
      const inWeek = event.at.getTime() >= time - 7 * DAY && event.at.getTime() < time;

      if (inWeek && event.kind === "payment") {
        cents += event.cents;
      }

      if (inWeek && event.kind === "refund") {
        cents -= event.cents;
      }
    }

    if (cents > 0) {
      const arrival = time + 2 * DAY;

      events.push({
        kind: "payout",
        at: new Date(time),
        cents,
        arrivalOn: dayOf(new Date(arrival)),
        status: arrival <= end.getTime() ? PayoutStatus.Paid : PayoutStatus.InTransit,
      });

      cents = 0;
    }
  }

  // In the order it happened. A sort keeps the order of events of one moment.
  return events.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/* The plans that are sold, with the catalog added first for an app that sells none. */
function catalog(counts: SampleCounts): PlanChoice[] {
  if (listPlans().length === 0) {
    for (const each of CATALOG) {
      const product = upsertProduct({
        name: each.name,
        description: each.description,
        features: each.features,
        trialDays: each.trialDays,
      });

      upsertPrice({ productId: product.id, amountCents: each.monthCents, interval: PriceInterval.Month });
      upsertPrice({ productId: product.id, amountCents: each.yearCents, interval: PriceInterval.Year });

      counts.products += 1;
      counts.prices += 2;
    }
  }

  return planChoices(listPlans());
}

/* The email a business is written to at: "billing@harborstreetbakery.example". */
function emailOf(business: string): string {
  return `billing@${business.toLowerCase().replace(/[^a-z]/g, "")}.example`;
}

/**
 * Fills billing with a sample history: `customers` customers who join over
 * the last `months` months, each with a subscription whose vendor is
 * "test", its renewals, and a few upgrades, downgrades, cancels, failed
 * payments and refunds, with a payout each week. A few customers are in a
 * trial on `today`, one has a payment that failed and one has asked to
 * cancel, so every status billing's pages show is there. An app that sells
 * no plan gets three products with a monthly and a yearly price first.
 *
 * Every row is written by upsertCustomer, upsertSubscription,
 * recordPayment, recordRefund and recordPayout, in the order it happened
 * and with its own date, so the history rows are written and the `onPaid`,
 * `onRefunded`, `onPayout`, `onSubscriptionChanged` and `onPlanChanged`
 * hooks are called as they are for a real business. All of it is one
 * transaction: a hook that throws leaves nothing. The renewal job renews
 * the subscriptions from `today` on, and a user of `users` can switch,
 * cancel and resume their plan on the subscription page.
 *
 * A second call writes nothing and returns zeros: the first subscription of
 * the sample is looked for by its vendorId. On a deploy machine it throws a
 * ForbiddenError. Nothing calls it by itself.
 *
 * @server
 */
export async function sample(options: SampleOptions = {}): Promise<SampleCounts> {
  const counts: SampleCounts = { products: 0, prices: 0, customers: 0, subscriptions: 0, payments: 0, refunds: 0, payouts: 0 };

  if (isDeployMachine()) {
    throw new ForbiddenError();
  }

  if (findSubscriptionByVendorId(TEST_VENDOR, "sample_1")) {
    return counts;
  }

  const customers = Math.max(0, Math.floor(options.customers ?? 22));
  const months = Math.max(1, Math.floor(options.months ?? 8));
  const today = options.today ?? localDay();
  const users = options.users ?? [];

  return await db.tx(async () => {
    const events = samplePlan(catalog(counts), customers, months, today);
    const customerIds: string[] = [];
    const subscriptionIds: string[] = [];
    const paymentIds = new Map<string, string>();

    // No row is dated after this moment, whatever the time zone of the server.
    const latest = Date.now();
    const when = (at: Date) => new Date(Math.min(at.getTime(), latest));

    for (let i = 0; i < customers; i += 1) {
      const business = BUSINESSES[i % BUSINESSES.length];
      const name = i < BUSINESSES.length ? business : `${business} ${Math.floor(i / BUSINESSES.length) + 1}`;

      // A user who has a plan keeps it and gets no second one, and a user
      // who is a customer already stays that customer.
      const userId = users[i] && !planOf(users[i]) ? users[i] : undefined;
      const existing = userId ? findCustomerByUserId(userId) : undefined;

      if (existing) {
        customerIds.push(existing.id);
      } else {
        customerIds.push(upsertCustomer({ userId, name, email: emailOf(name) }).id);
        counts.customers += 1;
      }
    }

    for (const event of events) {
      switch (event.kind) {
        case "start": {
          const started = await upsertSubscription({
            customerId: customerIds[event.customer],
            priceId: event.price.priceId,
            status: event.trialEndsAt === null ? SubscriptionStatus.Active : SubscriptionStatus.Trialing,
            startedAt: when(event.at),
            trialEndsAt: event.trialEndsAt,
            currentPeriodEndsAt: event.periodEndsAt,
            quantity: event.quantity,
            vendor: TEST_VENDOR,
            vendorId: `sample_${event.customer + 1}`,
          });

          subscriptionIds[event.customer] = started.id;
          counts.subscriptions += 1;

          break;
        }

        case "change":
          await upsertSubscription({
            id: subscriptionIds[event.customer],
            customerId: customerIds[event.customer],
            status: event.status,
            priceId: event.price?.priceId,
            currentPeriodEndsAt: event.periodEndsAt,
            canceledAt: event.canceledAt,
            endedAt: event.endedAt ?? (event.status === SubscriptionStatus.Canceled ? when(event.at) : undefined),
            changedAt: when(event.at),
          });

          break;

        case "payment": {
          const recorded = await recordPayment({
            vendor: TEST_VENDOR,
            vendorId: `sample_${event.customer + 1}_${event.number}`,
            subscriptionId: subscriptionIds[event.customer],
            occurredAt: when(event.at),
            grossCents: event.cents,
            description: event.description,
          });

          paymentIds.set(`${event.customer}_${event.number}`, recorded.record.id);
          counts.payments += 1;

          break;
        }

        case "refund":
          await recordRefund({
            vendor: TEST_VENDOR,
            vendorId: `sample_refund_${event.customer + 1}_${event.number}`,
            paymentId: paymentIds.get(`${event.customer}_${event.number}`) as string,
            occurredAt: when(event.at),
            amountCents: event.cents,
          });

          counts.refunds += 1;

          break;

        default:
          await recordPayout({
            vendor: TEST_VENDOR,
            vendorId: `sample_payout_${dayOf(event.at)}`,
            occurredAt: when(event.at),
            arrivalOn: event.arrivalOn,
            amountCents: event.cents,
            status: event.status,
          });

          counts.payouts += 1;
      }
    }

    return counts;
  });
}
