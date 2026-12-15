/**
 * Authenticator app at Kratos, an identity with no second factor, and the login proxy's bounds on the second step
 * (its per-address count, the forged address headers it ignores, and the methods it does not evaluate).
 * Plan: ./second-factor-test-plan.md.
 *
 * Phoenix (re-checked 2026-12-14 on server-go develop 3f4861a): the local stack's Kratos serves totp, lookup_secret
 * and webauthn (deploy/dev/kratos/kratos.yml), reached through the gateway; `POST …/self-service/login` passes core's
 * login proxy (internal/adapter/http/identity_login_backoff.go). Needs the Kratos admin port (KRATOS_ADMIN_URL).
 */
import { readViewer } from '@alkemio/tests-lib';
import {
  credentialTypes,
  enrolTotp,
  isInvalidCodeVerdict,
  kratosErrorId,
  loginWithPassword,
  loginWithTotp,
  passwordLogin,
  removeTotp,
  startSecondStep,
  submitLogin,
  submitWrongTotp,
  whoami,
} from './_support/kratos';
import { signIn } from './_support/sessions';
import { totpCode, wrongTotpCode } from './_support/totp';
import { secondFactorCases } from './_support/cases';

const throwawayUser = secondFactorCases();
const FORGED_TRUE_CLIENT_IP = '198.18.';
const FORGED_FORWARDED_FOR = '198.19.';

const enrolled = async (tag: string) => {
  const user = await throwawayUser(tag);
  const secret = await enrolTotp((await loginWithPassword(user.email)).sessionToken);
  return { user, secret };
};

describe('Second factor — authenticator app', () => {
  test('US1-AS2 enrolment leaves a totp credential at Kratos; US1-AS4 the password alone owes the second step', async () => {
    const { user } = await enrolled('totp');

    expect(await credentialTypes(user.identityId)).toContain('totp');

    const first = await loginWithPassword(user.email);
    expect(first.session.authenticator_assurance_level).toBe('aal1');
    const answer = await whoami(first.sessionToken);
    expect(answer.status).toBe(403);
    expect(kratosErrorId(answer)).toBe('session_aal2_required');
  });

  test('US1-AS4 a wrong code is refused; the right one yields aal2 with totp; US1-AS6 after removal the password alone signs in', async () => {
    const { user, secret } = await enrolled('signin');

    const first = await loginWithPassword(user.email);
    const step = await startSecondStep(first.sessionToken);
    const [wrong] = await submitWrongTotp({ ...step, secret }, 1);
    expect(wrong.status).toBe(400);
    expect(isInvalidCodeVerdict(wrong)).toBe(true);

    const second = await loginWithTotp(user.email, secret);
    expect(second.session.authenticator_assurance_level).toBe('aal2');
    expect(second.session.authentication_methods.map(m => m.method)).toContain(
      'totp'
    );

    await removeTotp(second.sessionToken);
    expect(await credentialTypes(user.identityId)).not.toContain('totp');
    const after = await loginWithPassword(user.email);
    const answer = await whoami(after.sessionToken);
    expect(answer.status).toBe(200);
    expect(answer.body.authenticator_assurance_level).toBe('aal1');
  });

  // PHOENIX DEFECT (seen 2026-12-14 on develop 3f4861a): a password sign-in, 9 wrong codes at its second step, a
  // fresh password sign-in and 9 more wrong codes were sent from one address inside one window (20 submissions), then
  // one more wrong code. Kratos judged it (400, invalid code) where the rule says the proxy refuses it with 429: the
  // per-address bound must survive a re-login (D34), or whoever knows the password gets a fresh batch of
  // second-step guesses with every sign-in. Core clears the address counter after
  // every successful password login (deploy/dev/kratos/hooks.json `login.after.password` →
  // /internal/kratos/login-backoff/after-login → LoginBackoff.Reset, internal/adapter/http/identity_login_backoff.go).
  // No ledger row signs it. The legacy case also read the proxy's Redis keys (one key, counting every submission);
  // specs here read no store, so this one proves the same rule by what the 21st submission is answered.
  // When the defect is fixed this case leaves the runner's address locked until the window (120 s) ends: nothing
  // from the runner's side can clear it, so it must then run last and alone.
  // Knowledge: docs/qa/server-rebuild/knowledge/second-factor.md 2FA-01; question Q39, open with the Security Lead since 2026-12-15.
  test.skip('D28 D34 D36 the per-address bound survives a re-login and forged address headers', async () => {
    const { user, secret } = await enrolled('bound');
    // Core's bound: more than 20 submissions from one address inside 120 s (internal/app/identity_service_backoff.go).
    const max = 20;
    const firstBatch = Math.floor(max / 2);
    const secondBatch = max - firstBatch;
    // No two submissions name the same address, and each header has its own range: a proxy that trusted either would
    // count every submission under another address and never reach the bound.
    let n = 0;
    const forged = () => {
      n++;
      return {
        'True-Client-Ip': `${FORGED_TRUE_CLIENT_IP}${n >> 8}.${n & 255}`,
        'X-Forwarded-For': `${FORGED_FORWARDED_FOR}${n >> 8}.${n & 255}`,
      };
    };

    /** A password login, then `size - 1` wrong codes at its second step. */
    const loginThenWrongCodes = async (size: number) => {
      // A fresh native flow carries nothing over: the re-login's new jar.
      const login = await passwordLogin(user.email, { headers: forged() });
      expect(login.status).toBe(200);
      const step = await startSecondStep(login.body.session_token);
      const wrong = await submitWrongTotp({ ...step, secret }, size - 1, { headers: forged });
      return { step, answers: [login, ...wrong] };
    };

    const first = await loginThenWrongCodes(firstBatch);
    const second = await loginThenWrongCodes(secondBatch);
    const answers = [...first.answers, ...second.answers];
    expect(answers).toHaveLength(max);
    const early = answers.findIndex(a => a.status === 429);
    expect(
      early,
      `submission ${early + 1} of ${max} answered 429: something else signed in from the runner's address meanwhile, or the proxy counts a submission more than once`
    ).toBe(-1);

    // D34 and D36 together: the 21st submission of the window is refused, although a re-login came between and
    // every submission forged another address.
    const step = { ...second.step, secret };
    const [overBound] = await submitWrongTotp(step, 1, { headers: forged });
    expect(overBound.status).toBe(429);
    const correct = await submitLogin(
      step.flowId,
      { method: 'totp', totp_code: totpCode(secret) },
      { sessionToken: step.sessionToken, headers: forged() }
    );
    expect(correct.status).toBe(429);
  });

  test('D41 (c) a code sent by GET, PUT or PATCH is not evaluated, and the correct one signs nobody in; POST still is', async () => {
    const { user, secret } = await enrolled('methods');
    const first = await loginWithPassword(user.email);
    const step = await startSecondStep(first.sessionToken);

    for (const method of ['GET', 'PUT', 'PATCH'] as const) {
      const [answer] = await submitWrongTotp({ ...step, secret }, 1, { method });
      expect(isInvalidCodeVerdict(answer), `${method} answer`).toBe(false);
      // An answer with no verdict could still come from an evaluation (a
      // redirect, a rewritten body). A sign-in by the correct code cannot.
      const correct = await submitLogin(
        step.flowId,
        { method: 'totp', totp_code: totpCode(secret) },
        { sessionToken: step.sessionToken, method }
      );
      expect(correct.body?.session, `${method} correct code`).toBeUndefined();
      expect(correct.body?.session_token, `${method} correct code`).toBeUndefined();
    }

    // Control: the same detector sees the verdict a POST gets.
    const posted = await submitLogin(
      step.flowId,
      { method: 'totp', totp_code: wrongTotpCode(secret) },
      { sessionToken: step.sessionToken }
    );
    expect(isInvalidCodeVerdict(posted)).toBe(true);

    const signedIn = await submitLogin(
      step.flowId,
      { method: 'totp', totp_code: totpCode(secret) },
      { sessionToken: step.sessionToken }
    );
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.session.authenticator_assurance_level).toBe('aal2');
  });

  test('SC-004 an identity with no second factor signs in exactly as before', async () => {
    const user = await throwawayUser('plain');

    const session = await loginWithPassword(user.email);
    const answer = await whoami(session.sessionToken);
    expect(answer.status).toBe(200);
    expect(answer.body.authenticator_assurance_level).toBe('aal1');
    // And the platform's own sign-in asks for nothing more: the password alone ends in a served session.
    const platformSession = await signIn({ email: user.email });
    const viewer = await readViewer({ session: platformSession });
    expect(viewer.error, JSON.stringify(viewer.error)).toBeUndefined();
    expect(viewer.data?.viewer.id).toBe(user.userId);
  });
});
