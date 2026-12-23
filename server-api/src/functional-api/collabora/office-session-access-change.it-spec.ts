/**
 * An Office session follows its holder's access (server-go#331).
 *
 * `openDocument` hands out a session token that the Office editor then uses on its own, for up to eight hours, to read
 * and save the document. The GraphQL side checks the caller on every request; the editor's calls check only the stored
 * session. So when the holder loses access, the session has to be withdrawn.
 *
 * The cases call the editor's endpoints directly with the token (see collabora.request.params.ts), as the editor does.
 *
 * Technique: state transition (member -> removed), plus the same transition with sessions being requested while the
 * removal is processed.
 *
 * server-go#334 is NOT proven here. Its gap lies between the server's recheck and the storing of a new session, and
 * the recheck runs some hundreds of milliseconds after the removal, when new requests are already refused. Measured on
 * 2026-12-23 against a file service built without the #334 check: about 8,000 requests around 42 removals, down to
 * 1 ms apart, and not one session survived. No request pattern from outside reaches the gap, so that fix stays with
 * the server's own unit test. The last case guards the neighbouring rule: sessions requested around a removal do not
 * outlive it.
 *
 * Not covered here: a change from write to read-only (a member already writes every Office document the Space shows
 * them, so there is no smaller right to fall back to), and expiry after eight hours.
 */
import { readFileSync } from 'node:fs';
import { leave, PhoenixErrorCode, setRoles, TestUser, TestUserManager } from '@alkemio/tests-lib';
import { plainUser, type Person } from '../_support/platform-users';
import { newSpace, seat, uid, type SpaceRef } from '../journey/conversion/move.support';
import {
  collaboraFixtures,
  createCollaboraFramingCallout,
  getCollaboraEditorUrl,
  grantOfficeDocuments,
  officeSessionDownload,
  officeSessionInfo,
  officeSessionSave,
} from './collabora.request.params';

const ADMIN = TestUser.GLOBAL_ADMIN;
/** The withdrawal is asynchronous (the file service hears of the access change). About 0.7 s on a local stack. */
const WITHDRAWN_WITHIN_MS = 15_000;
const REFUSED = 401;

let space: SpaceRef;
let documentId = '';
let removed: Person;
let leaver: Person;
let stayer: Person;
let racer: Person;

const sessionOf = async (who: Person | typeof ADMIN): Promise<string> => {
  const opened = await getCollaboraEditorUrl(documentId, who === ADMIN ? ADMIN : (who as Person).actor);
  if (!opened.result) throw new Error(`no Office session: ${JSON.stringify(opened.errors)}`);
  return opened.result.token;
};

const expectWithdrawn = (token: string) =>
  expect.poll(async () => (await officeSessionInfo(documentId, token)).status, { timeout: WITHDRAWN_WITHIN_MS, interval: 100 }).toBe(REFUSED);

const ok = (result: { error?: unknown }, what: string) => {
  if (result.error) throw new Error(`${what}: ${JSON.stringify(result.error)}`);
};

beforeAll(async () => {
  const account = (await TestUserManager.user(ADMIN)).accountId;
  space = await newSpace({ account });
  await grantOfficeDocuments(space.id);
  [removed, leaver, stayer, racer] = await Promise.all([
    plainUser('office-session-removed'),
    plainUser('office-session-leaver'),
    plainUser('office-session-stayer'),
    plainUser('office-session-racer'),
  ]);
  for (const person of [removed, leaver, stayer, racer]) await seat(person, [space]);
  documentId = (await createCollaboraFramingCallout(space.id, `office-session-${uid()}`)).documentId;
});

// The Space is deleted by the shared hook in setupTests.ts, which also honours KEEP_SCENARIO_SPACES.

describe('an Office session is withdrawn when its holder loses access (server-go#331)', () => {
  let removedToken = '';
  let stayerToken = '';
  let adminToken = '';
  let beforeRemoval: { info: Awaited<ReturnType<typeof officeSessionInfo>>; download: number };

  // The transition is made once, here, so that every case below stands on its own: each reads the state it needs.
  beforeAll(async () => {
    [removedToken, stayerToken, adminToken] = await Promise.all([sessionOf(removed), sessionOf(stayer), sessionOf(ADMIN)]);
    beforeRemoval = { info: await officeSessionInfo(documentId, removedToken), download: await officeSessionDownload(documentId, removedToken) };
    ok(await setRoles(space.id, removed.id, [], ADMIN), 'remove the member');
  });

  test("before the removal, the member's session read the document as that member, with the right to write", () => {
    expect(beforeRemoval.info).toEqual({ status: 200, userId: removed.id, userCanWrite: true });
    expect(beforeRemoval.download).toBe(200);
  });

  test('once the member is removed from the Space, their session is refused for reading, downloading and saving', async () => {
    // The same session answered 200 before the removal, so the refusal is the withdrawal and not a bad token.
    expect(beforeRemoval.info.status).toBe(200);

    await expectWithdrawn(removedToken);
    expect(await officeSessionDownload(documentId, removedToken)).toBe(REFUSED);
    expect(await officeSessionSave(documentId, removedToken, readFileSync(collaboraFixtures.replacement))).toBe(REFUSED);
  });

  test('and they get no new session', async () => {
    const reopened = await getCollaboraEditorUrl(documentId, removed.actor);

    expect(reopened.result).toBeUndefined();
    // A document the caller may not read reads as NOT_FOUND.
    expect(reopened.errors?.[0]?.code).toBe(PhoenixErrorCode.NOT_FOUND);
  });

  test('the sessions of the people who kept their access still work', async () => {
    // Read after the removed member's session is known to be gone, so "still works" is not just "not processed yet".
    await expectWithdrawn(removedToken);

    expect(await officeSessionInfo(documentId, stayerToken)).toEqual({ status: 200, userId: stayer.id, userCanWrite: true });
    expect((await officeSessionInfo(documentId, adminToken)).status).toBe(200);
  });

  test('a member who leaves on their own loses their session the same way', async () => {
    const token = await sessionOf(leaver);
    expect((await officeSessionInfo(documentId, token)).status).toBe(200);

    ok(await leave(space.id, leaver.actor), 'leave the Space');

    await expectWithdrawn(token);
  });
});

describe('Office sessions requested while the removal is processed (server-go#331)', () => {
  const ROUNDS = 6;
  const REQUESTS = 16;
  const SPREAD_MS = 150;
  const after = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

  test('no session requested around a removal outlives it', async () => {
    let served = 0;
    let refused = 0;
    const survivors: string[] = [];

    for (let round = 0; round < ROUNDS; round++) {
      if (round > 0) await seat(racer, [space]);

      // Requests are spread over SPREAD_MS and the removal starts a quarter of the way in, so that it is processed
      // while sessions are being handed out. The delays place the requests; nothing waits on them for a result.
      const requests = Array.from({ length: REQUESTS }, (_, i) => after((i * SPREAD_MS) / REQUESTS).then(() => getCollaboraEditorUrl(documentId, racer.actor)));
      const removal = after(SPREAD_MS / 4).then<{ error?: unknown }>(() => (round % 2 ? leave(space.id, racer.actor) : setRoles(space.id, racer.id, [], ADMIN)));
      const [answers, removalResult] = await Promise.all([Promise.all(requests), removal]);
      ok(removalResult, `round ${round}: remove the member`);

      const tokens = answers.filter(a => a.result).map(a => a.result!.token);
      // Only the answer a removed member gets counts as a refusal; anything else is a fault, not the removal.
      const codes = answers.filter(a => !a.result).map(a => a.errors?.[0]?.code);
      expect(codes.filter(code => code !== PhoenixErrorCode.NOT_FOUND), `round ${round}: unexpected errors`).toEqual([]);
      served += tokens.length;
      refused += codes.length;

      // Every session that was handed out must be gone once the removal has been processed.
      let live = tokens;
      try {
        await expect
          .poll(
            async () => {
              const states = await Promise.all(live.map(token => officeSessionInfo(documentId, token)));
              live = live.filter((_, i) => states[i].status !== REFUSED);
              return live.length;
            },
            { timeout: WITHDRAWN_WITHIN_MS, interval: 100 }
          )
          .toBe(0);
      } catch {
        // Recorded, not thrown: the later rounds still run and the report names every round that kept a session.
        survivors.push(...live.map(() => `round ${round}`));
      }
    }

    // The removal fell between the requests: without both, the case ran beside the removal, not across it.
    expect(served, 'sessions handed out before the removal took effect').toBeGreaterThan(0);
    expect(refused, 'requests refused after the removal took effect').toBeGreaterThan(0);
    expect(survivors, 'sessions still valid after their holder was removed').toEqual([]);
  }, 180_000);
});
