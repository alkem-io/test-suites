import { expectNoMail, listMails, markMailbox, waitForMails, type Mail } from '@alkemio/tests-lib';

/** Once the expected mail is in, its siblings have this long to show up, so "exactly one" is a count, not a race. */
const SETTLE_MS = 2_500;
/** A "no mail" claim only means something once nothing has arrived for this long. */
const QUIET_PERIOD_MS = 4_000;
const DELIVERY_TIMEOUT_MS = 20_000;

/**
 * Runs `action` and returns the mail that arrived for `address` during it (read by recipient after a Swarmail mark;
 * the shared inbox is never wiped). With `expected > 0` it waits for that many, then lets a surplus land; with
 * `expected === 0` it holds a full quiet period so an absence cannot pass vacuously.
 */
export const mailsToAfter = async (action: () => Promise<unknown>, address: string, expected: number): Promise<Mail[]> => {
  const since = await markMailbox();
  await action();
  if (expected === 0) {
    try {
      await expectNoMail({ to: address, since }, QUIET_PERIOD_MS);
    } catch {
      // the caller's assertion on the returned list carries the message
    }
    return listMails({ to: address, since });
  }
  try {
    await waitForMails({ to: address, since }, { count: expected, timeoutMs: DELIVERY_TIMEOUT_MS });
  } catch {
    return listMails({ to: address, since });
  }
  try {
    await waitForMails({ to: address, since }, { count: expected + 1, timeoutMs: SETTLE_MS });
  } catch {
    // no surplus
  }
  return listMails({ to: address, since });
};

/** Subject and recipient of every mail, for assertion messages. */
export const mailSummary = (mails: Mail[]): string => JSON.stringify(mails.map(m => [m.to, m.subject]));
