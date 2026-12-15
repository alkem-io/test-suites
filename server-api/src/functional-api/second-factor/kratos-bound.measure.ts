/**
 * A ONE-OFF MEASUREMENT, not a test: does
 * Kratos itself bound wrong codes at the second step, past the login proxy?
 * Run once, by path, LAST of the measurements — never by CI:
 *
 *   cd server-api && SECOND_FACTOR_MEASURE=1 pnpm exec vitest run --project second-factor-measure kratos-bound
 *
 * server-go (ported 2026-12-14, develop 3f4861a): Kratos' own public port is not published by the local stack, so
 * every submission goes through the gateway, where each POST to the login route passes core's login proxy (more
 * than 20 POSTs from one address inside its 120 s window are refused with 429, reason `ip`; server-go
 * internal/app/identity_service_backoff.go). The proxy clears an address's count on a successful password sign-in
 * (the open defect of `factors-totp` D28 D34 D36), so this measurement signs the probe user in again every
 * `RELOGIN_EVERY` wrong codes: the codes then reach Kratos and what Kratos does with a hundred of them is read.
 * The last line sends wrong codes with no sign-in in between and records where the proxy stops them; it leaves the
 * runner's address refused at the login route until the window ends (at most two minutes). Nothing is cleared.
 *
 * It has no failing outcome: "no bound" is a result. Copy the four `[second-factor R16]` lines into
 * second-factor-test-plan.md and the pull request. No line carries a code, a secret or a token.
 */
import { TestUser } from '@alkemio/tests-lib';
import {
  enrolTotp,
  isInvalidCodeVerdict,
  loginWithPassword,
  passwordLogin,
  startSecondStep,
  submitWrongTotp,
  type KratosAnswer,
  type SecondStep,
} from './_support/kratos';
import { readServedUser } from './_support/graphql';
import { secondFactorCases } from './_support/cases';

const throwawayUser = secondFactorCases();
const LIMIT = 100;
/** Below the proxy's 20 POSTs per address and window, the sign-in itself included. */
const RELOGIN_EVERY = 15;
/** Above the proxy's bound: the run that is meant to meet it. */
const PROXY_PROBE = 30;

// A server error or no answer at all is not a bound: only a 4xx refusal is.
const inconclusive = (answer: KratosAnswer) => !answer.status || answer.status >= 500;

/** The login proxy's own refusal (never Kratos'): 429 with the counter that tripped. */
const proxyRefusal = (answer: KratosAnswer): string | undefined =>
  answer.status === 429 && typeof answer.body?.error?.reason === 'string' ? answer.body.error.reason : undefined;

const verdict = (answer: KratosAnswer) => {
  if (isInvalidCodeVerdict(answer)) return 'code invalid, try again (no bound)';
  const proxy = proxyRefusal(answer);
  if (proxy) return `refused by the login proxy, not by Kratos: 429 reason ${proxy}`;
  const detail = `${answer.status} ${JSON.stringify(answer.body?.error ?? answer.body?.ui?.messages ?? '').slice(0, 200)}`;
  return inconclusive(answer) ? `inconclusive, not a bound: ${detail}` : `refused: ${detail}`;
};

/** A password sign-in (which also clears this address's count at the proxy) and the second step it owes. */
const freshSecondStep = async (email: string): Promise<SecondStep> => {
  const login = await passwordLogin(email);
  if (login.status !== 200 || !login.body?.session_token) {
    throw new Error(`the password step was not granted — ${verdict(login)}`);
  }
  return startSecondStep(login.body.session_token);
};

test('R16 Kratos’ own bound on wrong second-step codes, and whether a new flow or a re-login escapes it', async () => {
  const user = await throwawayUser('probe');
  // The cleanup removes the user as the platform admin: that session is made now, before the address is refused.
  await readServedUser(TestUser.GLOBAL_ADMIN);
  const secret = await enrolTotp((await loginWithPassword(user.email)).sessionToken);

  // 1. Kratos' own bound: one flow, a hundred wrong codes, the proxy's count cleared by a sign-in on the way.
  const step = await freshSecondStep(user.email);
  let sent = 0;
  let last: KratosAnswer | undefined;
  while (sent < LIMIT) {
    if (sent > 0 && sent % RELOGIN_EVERY === 0) await loginWithPassword(user.email);
    [last] = await submitWrongTotp({ ...step, secret }, 1);
    sent++;
    if (!isInvalidCodeVerdict(last)) break;
  }
  let outcome = `none within ${LIMIT} on one flow (a password sign-in every ${RELOGIN_EVERY} codes kept the login proxy out of the way)`;
  if (last && !isInvalidCodeVerdict(last)) {
    if (proxyRefusal(last)) outcome = `not measured: the run stopped after ${sent} wrong codes — ${verdict(last)}`;
    else if (inconclusive(last)) outcome = `inconclusive: the run stopped after ${sent} wrong codes on a server error — ${verdict(last)}`;
    else outcome = `Kratos refused the flow after ${sent} wrong codes — ${verdict(last)}`;
  }
  console.log(`[second-factor R16] bound: ${outcome}`);

  // A bound that ends the session or refuses a new flow is itself a verdict.
  const wrongCodeAfter = async (open: () => Promise<SecondStep>): Promise<string> => {
    try {
      const [answer] = await submitWrongTotp({ ...(await open()), secret }, 1);
      return verdict(answer);
    } catch (error) {
      return `no second step to submit to — ${String(error).slice(0, 300)}`;
    }
  };
  // Each opens after a sign-in, so the proxy's count is not what answers.
  await loginWithPassword(user.email);
  console.log(
    `[second-factor R16] new second-step flow: ${await wrongCodeAfter(() => startSecondStep(step.sessionToken))}`
  );
  console.log(`[second-factor R16] fresh password login: ${await wrongCodeAfter(() => freshSecondStep(user.email))}`);

  // 2. What a caller meets with no sign-in in between: where the login proxy stops the codes. Run last: from here
  // this address is refused at the login route until the proxy's window ends.
  const proxied = await freshSecondStep(user.email);
  let throughProxy = 0;
  let stopped: KratosAnswer | undefined;
  while (throughProxy < PROXY_PROBE) {
    const [answer] = await submitWrongTotp({ ...proxied, secret }, 1);
    if (!isInvalidCodeVerdict(answer)) {
      stopped = answer;
      break;
    }
    throughProxy++;
  }
  console.log(
    `[second-factor R16] through the gateway with no sign-in in between: ${
      stopped
        ? `${throughProxy} wrong codes reached Kratos, the next was ${verdict(stopped)}`
        : `none of ${PROXY_PROBE} wrong codes was refused`
    }`
  );

  // It ran to the end; nothing here is a pass or a fail of the product.
  expect(sent).toBeGreaterThan(0);
});
