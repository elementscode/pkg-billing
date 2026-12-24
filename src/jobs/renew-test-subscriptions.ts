import { Job } from "@elements/app";
import { renewTestSubscriptions } from "../renewal";

/**
 * Runs renewTestSubscriptions in a worker. An app schedules it from a cron
 * line in its index.ts:
 *
 *   app.cron("every 1h", "renew test subscriptions", () => new RenewTestSubscriptionsJob().schedule());
 *
 * A run that fails is tried again, and a run that follows another changes
 * nothing the first one changed.
 */
export class RenewTestSubscriptionsJob extends Job {
  static maxAttempts = 3;
  static timeoutMs = 5 * 60 * 1000;

  async run() {
    await renewTestSubscriptions();
  }
}
