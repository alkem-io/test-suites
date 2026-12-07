/**
 * What stops an account deletion, and what a deletion leaves behind (contributor-management knowledge CM-23..CM-26;
 * legacy 054 US1, US2, US4, US5).
 *
 * Phoenix: `deletePreflight(id)` lists what blocks the deletion (`blockers` by kind, `allowed`); `parkActor(id, SCRUB)`
 * is the deletion and is refused while a blocker stands — for the user and for a platform admin alike (FC-D26: no
 * cascade). KEPT, the removal that can be undone, is for administrators (FC-I3). The plain delete, restore and
 * session cases are in delete-user.it-spec.ts. Every case runs on throwaway users.
 */
import {
  createInnovationPack,
  createOrganization,
  createSpace,
  invite,
  ParkMode,
  parkActor,
  PlatformRole,
  readAdminNode,
  readAuditEntries,
  readDeletePreflight,
  RequestEvent,
  respondToRequest,
  setRoles,
  TestUser,
  transfer,
  UniqueIDGenerator,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = () => `delacc${UniqueIDGenerator.getID()}`.toLowerCase();
const exists = async (id: string) => ((await readAdminNode(id, ADMIN)).data?.node ?? null) !== null;

const preflight = async (id: string, actor: any) => {
  const res = await readDeletePreflight(id, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.deletePreflight as { allowed: boolean; truncated: boolean; blockers: { kind: string; resourceKind: string; count: number }[] };
};
const kinds = (p: { blockers: { kind: string; resourceKind: string; count: number }[] }) =>
  p.blockers.map(b => `${b.kind}:${b.resourceKind}:${b.count}`).sort();

/** A user whose account may host spaces and packs. */
const hostingUser = (prefix: string) => platformUser(prefix, PlatformRole.FEATURE_BETA_TESTER);

const spaceOn = async (user: Person) => {
  const handle = uid();
  const res = await createSpace({ account: user.accountId, handle, displayName: `Space ${handle}` }, user.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data!.createSpace.node.id;
};

describe('Deleting an account: blockers', () => {
  test('a user with nothing to resolve is allowed, deletes the account and is gone', async () => {
    const user = await plainUser('delacc-free');
    const check = await preflight(user.id, user.actor);
    expect(check).toMatchObject({ allowed: true, blockers: [], truncated: false });

    expect((await parkActor(user.id, ParkMode.Scrub, user.actor)).error).toBeUndefined();
    expect(await exists(user.id)).toBe(false);
  });

  // US2: a hosted space blocks until it is gone from the account.
  test('a hosted space blocks the deletion for the user and for the platform admin, until it moves to another account', async () => {
    const user = await hostingUser('delacc-space');
    const space = await spaceOn(user);

    const blocked = await preflight(user.id, user.actor);
    expect(blocked.allowed).toBe(false);
    expect(kinds(blocked)).toEqual(['HOSTED:space:1']);
    for (const actor of [user.actor, ADMIN]) {
      expect((await parkActor(user.id, ParkMode.Scrub, actor)).error).toBeDefined();
    }
    expect(await exists(user.id)).toBe(true);
    expect(await exists(space)).toBe(true);

    const receiver = await hostingUser('delacc-recv');
    expect((await transfer(space, receiver.accountId, ADMIN)).error).toBeUndefined();
    expect(await preflight(user.id, user.actor)).toMatchObject({ allowed: true, blockers: [] });
    expect((await parkActor(user.id, ParkMode.Scrub, user.actor)).error).toBeUndefined();
    expect(await exists(user.id)).toBe(false);
    // The space lives on under its new host.
    expect(await exists(space)).toBe(true);
  });

  test('a hosted pack blocks the deletion and is counted under its own kind', async () => {
    const user = await hostingUser('delacc-pack');
    const pack = await createInnovationPack(user.accountId, `Pack ${uid()}`, user.actor);
    expect(pack.error, JSON.stringify(pack.error)).toBeUndefined();

    const blocked = await preflight(user.id, user.actor);
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockers.map(b => b.kind)).toEqual(['HOSTED']);
    expect(blocked.blockers[0].count).toBe(1);
    expect((await parkActor(user.id, ParkMode.Scrub, user.actor)).error).toBeDefined();
    expect(await exists(user.id)).toBe(true);
  });

  test('two hosted spaces are counted as two', async () => {
    const user = await hostingUser('delacc-two');
    await spaceOn(user);
    await spaceOn(user);
    expect(kinds(await preflight(user.id, user.actor))).toEqual(['HOSTED:space:2']);
  });

  // US4: the only owner of an organisation.
  test('the sole owner of an organisation is blocked until a second owner exists', async () => {
    const creator = await platformUser('delacc-owner', PlatformRole.FEATURE_ORGANIZATION_CREATOR);
    const name = uid();
    const org = (await createOrganization({ displayName: name, handle: name }, creator.actor)).data!.createOrganization.node.id;
    expect((await setRoles(org, creator.id, ['associate', 'admin', 'owner'], creator.actor)).error).toBeUndefined();

    const blocked = await preflight(creator.id, creator.actor);
    expect(blocked.allowed).toBe(false);
    expect(blocked.blockers.map(b => b.kind)).toContain('LAST_HOLDER');
    expect((await parkActor(creator.id, ParkMode.Scrub, creator.actor)).error).toBeDefined();
    expect(await exists(creator.id)).toBe(true);

    const second = await plainUser('delacc-owner2');
    const sent = (await invite(org, { actors: [second.id] }, creator.actor)).data!.invite[0] as any;
    expect((await respondToRequest(sent.request.id, RequestEvent.ACCEPT, second.actor)).error).toBeUndefined();
    expect((await setRoles(org, second.id, ['associate', 'owner'], creator.actor)).error).toBeUndefined();

    expect((await preflight(creator.id, creator.actor)).blockers.map(b => b.kind)).not.toContain('LAST_HOLDER');
    expect((await parkActor(creator.id, ParkMode.Scrub, creator.actor)).error).toBeUndefined();
    expect(await exists(creator.id)).toBe(false);
    expect(await exists(org)).toBe(true);
  });

  test("a user cannot read another user's blockers", async () => {
    const user = await hostingUser('delacc-private');
    await spaceOn(user);
    const other = await plainUser('delacc-other');
    const res = await readDeletePreflight(user.id, other.actor);
    const leaked = !res.error && (res.data!.deletePreflight.blockers.length > 0 || res.data!.deletePreflight.allowed);
    expect(leaked, JSON.stringify(res.data)).toBe(false);
  });

  // FC-I3: the removal that keeps a restorable record is for administrators.
  test('a user cannot remove their own account in the restorable way', async () => {
    const user = await plainUser('delacc-kept');
    expect((await parkActor(user.id, ParkMode.Kept, user.actor)).error).toBeDefined();
    expect(await exists(user.id)).toBe(true);
  });
});

describe('Deleting an account: the record that stays', () => {
  let reader: Person;

  beforeAll(async () => {
    reader = await platformUser('delacc-audit', PlatformRole.AUDIT_READER);
  });

  const rowsFor = async (subject: string) =>
    (await readAuditEntries({ subject }, reader.actor)).data!.auditEntries.edges.map(e => e.node);

  // US1: one surviving row, self-initiated, with no personal data.
  test('a self-deletion leaves an audit row that names no e-mail address', async () => {
    const user = await plainUser('delacc-self');
    expect((await parkActor(user.id, ParkMode.Scrub, user.actor)).error).toBeUndefined();

    const rows = await rowsFor(user.id);
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(user.email);
    expect(JSON.stringify(rows).toLowerCase()).not.toContain(user.email.split('@')[0].toLowerCase());
  });

  // US5: an admin deleting somebody else is recorded with the admin as initiator.
  test('a deletion by the platform admin is recorded with the admin as initiator, and no e-mail address', async () => {
    const user = await plainUser('delacc-byadmin');
    expect((await parkActor(user.id, ParkMode.Scrub, ADMIN)).error).toBeUndefined();

    const rows = await rowsFor(user.id);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some(r => r.initiator && r.initiator.id !== user.id)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(user.email);
  });

  test('a refused deletion leaves the user in place and writes no deletion row', async () => {
    const user = await platformUser('delacc-refused', PlatformRole.FEATURE_BETA_TESTER);
    const handle = uid();
    expect((await createSpace({ account: user.accountId, handle, displayName: `Space ${handle}` }, user.actor)).error).toBeUndefined();
    const before = (await rowsFor(user.id)).length;
    expect((await parkActor(user.id, ParkMode.Scrub, user.actor)).error).toBeDefined();
    expect(await exists(user.id)).toBe(true);
    expect((await rowsFor(user.id)).length).toBe(before);
  });
});
