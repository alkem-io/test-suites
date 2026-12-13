/**
 * An organisation's account licence (entitlements knowledge ENT-15, ENT-43; legacy "Get Organization Account
 * Authorization and License privileges").
 *
 * Phoenix: an organisation has an account of its own (`Organization.account`). It starts on the Base plan with no
 * allowance, so nothing can be created on it. A plan is assigned by the platform (`assignPlan`), never by the
 * organisation itself; after that the people who act for the organisation create on its account, within the limits.
 * The licence is read by those people only: somebody outside is given no account at all.
 */
import {
  assignPlan,
  createAgent,
  createInnovationPack,
  createSpace,
  errorCode,
  execute,
  parkActor,
  ParkMode,
  PhoenixErrorCode,
  TestUser,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser } from '../_support/platform-users';
import { getLicensePlanByName } from '../license/license.params.request';
import { newOrganization, orgUid, personIn, type Org } from '../roleset/_support/organizations';

const ADMIN = TestUser.GLOBAL_ADMIN;
const ACCOUNT = `query OrgAccount($id: UUID!) {
  node(id: $id) { ... on Organization { account {
    id
    entitlements { name limit usage }
    canCreate { kind allowed reason }
    planAssignments { plan { name } }
    hosted { spaces { id } agents { id } }
  } } }
}`;

type Account = {
  id: string;
  entitlements: { name: string; limit: number | null; usage: number | null }[] | null;
  canCreate: { kind: string; allowed: boolean; reason: string | null }[];
  planAssignments: { plan: { name: string } }[];
  hosted: { spaces: { id: string }[]; agents: { id: string }[] };
};

const accountOf = async (org: Org, reader: GraphqlActor = org.admin.actor): Promise<Account | null> => {
  const res = await execute<any, any>(ACCOUNT as any, { id: org.id }, reader);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data.node.account;
};
const usage = (account: Account, name: string) => account.entitlements?.find(e => e.name === name);
const verdict = (account: Account, kind: string) => account.canCreate.find(c => c.kind === kind);
const plusPlan = async () => (await getLicensePlanByName('ACCOUNT_LICENSE_PLUS'))[0];

describe('An organisation\'s account licence', () => {
  // ENT-15
  test('a new organisation is on the Base plan with no allowance: nothing can be created on its account', async () => {
    const org = await newOrganization();
    const account = (await accountOf(org))!;

    expect(account.planAssignments.map(p => p.plan.name)).toEqual(['Base account']);
    expect(account.entitlements ?? []).toEqual([]);
    for (const kind of ['space', 'pack', 'vc']) expect(verdict(account, kind), kind).toMatchObject({ allowed: false, reason: 'ENTITLEMENT' });

    const handle = orgUid('orgent');
    expect(errorCode(await createSpace({ account: account.id, handle, displayName: handle }, org.admin.actor))).toBe(PhoenixErrorCode.ENTITLEMENT);
    expect(errorCode(await createInnovationPack(account.id, handle, org.admin.actor))).toBe(PhoenixErrorCode.ENTITLEMENT);
    expect(errorCode(await createAgent(account.id, { displayName: handle }, org.admin.actor))).toBe(PhoenixErrorCode.ENTITLEMENT);
    // The platform admin is held to the same allowance on somebody else's account.
    expect(errorCode(await createSpace({ account: account.id, handle: `${handle}a`, displayName: handle }, ADMIN))).toBe(PhoenixErrorCode.ENTITLEMENT);
  });

  test('the organisation cannot give itself a plan; the platform admin assigns it and the allowance appears', async () => {
    const org = await newOrganization();
    const owner = await personIn(org, 'orgent-owner', ['associate', 'owner']);
    const plus = await plusPlan();
    const account = (await accountOf(org))!;

    for (const actor of [org.admin.actor, owner.actor]) {
      expect(errorCode(await assignPlan({ plan: plus.id, target: account.id }, actor))).toBe(PhoenixErrorCode.FORBIDDEN);
    }
    expect((await accountOf(org))!.planAssignments.map(p => p.plan.name)).toEqual(['Base account']);

    expect((await assignPlan({ plan: plus.id, target: account.id }, ADMIN)).error).toBeUndefined();
    const licensed = (await accountOf(org))!;
    expect(licensed.planAssignments.map(p => p.plan.name).sort()).toEqual(['ACCOUNT_LICENSE_PLUS', 'Base account']);
    expect(usage(licensed, 'account-space-free')).toMatchObject({ limit: 3, usage: 0 });
    expect(usage(licensed, 'account-virtual-contributor')).toMatchObject({ limit: 3, usage: 0 });
    expect(usage(licensed, 'account-innovation-pack')).toMatchObject({ limit: 3, usage: 0 });
    for (const kind of ['space', 'pack', 'vc']) expect(verdict(licensed, kind), kind).toMatchObject({ allowed: true });
  });

  describe('with the plus plan', () => {
    let org: Org;
    let accountId: string;

    beforeAll(async () => {
      org = await newOrganization();
      accountId = (await accountOf(org))!.id;
      expect((await assignPlan({ plan: (await plusPlan()).id, target: accountId }, ADMIN)).error).toBeUndefined();
    });

    test('the organisation admin creates a space, a virtual contributor and a pack on the account, and each is counted', async () => {
      const handle = orgUid('orgent');
      const space = await createSpace({ account: accountId, handle, displayName: handle }, org.admin.actor);
      expect(space.error, JSON.stringify(space.error)).toBeUndefined();
      const agent = await createAgent(accountId, { displayName: handle }, org.admin.actor);
      expect(agent.error, JSON.stringify(agent.error)).toBeUndefined();
      expect((await createInnovationPack(accountId, handle, org.admin.actor)).error).toBeUndefined();

      const account = (await accountOf(org))!;
      expect(usage(account, 'account-space-free')).toMatchObject({ limit: 3, usage: 1 });
      expect(usage(account, 'account-virtual-contributor')).toMatchObject({ limit: 3, usage: 1 });
      expect(usage(account, 'account-innovation-pack')).toMatchObject({ limit: 3, usage: 1 });
      expect(account.hosted.spaces.map(s => s.id)).toEqual([space.data!.createSpace.node.id]);
      expect(account.hosted.agents.map(a => a.id)).toEqual([agent.data!.createAgent.node.id]);
    });

    test('a plain associate and somebody outside cannot create on the account, and the count stays', async () => {
      const associate = await personIn(org, 'orgent-associate');
      const outsider = await plainUser('orgent-outsider');
      const before = usage((await accountOf(org))!, 'account-space-free')!.usage;

      for (const actor of [associate.actor, outsider.actor]) {
        const handle = orgUid('orgent');
        expect(errorCode(await createSpace({ account: accountId, handle, displayName: handle }, actor))).toBe(PhoenixErrorCode.FORBIDDEN);
      }
      expect(usage((await accountOf(org))!, 'account-space-free')!.usage).toBe(before);
    });

    test('somebody outside is given no account for the organisation', async () => {
      const outsider = await plainUser('orgent-reader');
      expect(await accountOf(org, outsider.actor)).toBeNull();
      expect(await accountOf(org, 'anonymous')).toBeNull();
    });

    // Depends on the creations above: the account hosts a space.
    test('an organisation whose account hosts something cannot be deleted', async () => {
      expect(errorCode(await parkActor(org.id, ParkMode.Scrub, ADMIN))).toBe('ACCOUNT_DELETION_BLOCKED');
      expect((await accountOf(org))!.id).toBe(accountId);
    });
  });
});
