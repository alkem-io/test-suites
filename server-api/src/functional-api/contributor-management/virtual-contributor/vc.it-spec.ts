/**
 * A virtual contributor and the account that hosts it (legacy vc.it-spec.ts; contributor-management knowledge CM-25,
 * CM-26, CM-45).
 *
 * Phoenix: `createAgent(account, { displayName, knowledgeSource: 'space', knowledge })` creates a virtual contributor
 * whose knowledge is a space; it reads back as `Agent { account knowledgeKind knowledge }`. A user is deleted with
 * `parkActor(id, SCRUB)`. Creation, update and knowledge conversion are in vc-lifecycle.it-spec.ts.
 *
 * Every case works on a throwaway host with the Beta Tester feature role (the allowance for a space and a virtual
 * contributor, ENT-01 / ENT-16).
 */
import {
  createAgent,
  createSpace,
  errorCode,
  execute,
  invite,
  parkActor,
  ParkMode,
  PlatformRole,
  readRequests,
  TestUser,
  UniqueIDGenerator,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';

const uid = () => `vc${UniqueIDGenerator.getID()}`.toLowerCase();

const AGENT = `query VcData($id: UUID!) {
  node(id: $id) { id ... on Agent { knowledgeKind knowledge { id } account { id } } }
}`;
const agentAs = async (id: string, reader: GraphqlActor) => {
  const res = await execute<any, any>(AGENT as any, { id }, reader);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return res.data.node as { id: string; knowledgeKind: string | null; knowledge: { id: string } | null; account: { id: string } | null } | null;
};
const userExists = async (id: string) =>
  (await execute<any, any>('query VcHost($id: UUID!) { node(id: $id) { id } }' as any, { id }, TestUser.GLOBAL_ADMIN)).data?.node?.id === id;

describe('Virtual Contributor', () => {
  let host: Person;
  let spaceId: string;
  let vcId: string;

  beforeAll(async () => {
    host = await platformUser('vc-host', PlatformRole.FEATURE_BETA_TESTER);
    const name = uid();
    const space = await createSpace({ account: host.accountId, handle: name, displayName: name }, host.actor);
    expect(space.error, JSON.stringify(space.error)).toBeUndefined();
    spaceId = space.data!.createSpace.node.id;
    const vc = await createAgent(host.accountId, { displayName: uid(), knowledgeSource: 'space', knowledge: spaceId }, host.actor);
    expect(vc.error, JSON.stringify(vc.error)).toBeUndefined();
    vcId = vc.data!.createAgent.node.id;
  });

  // Legacy: the virtual contributor reads back with its account and its body of knowledge (the space).
  test('query virtual contributor data', async () => {
    const vc = await agentAs(vcId, host.actor);

    expect(vc?.account?.id).toEqual(host.accountId);
    expect(vc?.knowledgeKind).toEqual('space');
    expect(vc?.knowledge?.id).toEqual(spaceId);
  });

  // CM-25: "A user cannot be deleted while their account still hosts a Space, virtual contributor, innovation pack
  // or innovation hub." Refused for the user and for an admin alike (legacy: the generic refusal).
  test('should not delete user who hosts an account', async () => {
    expect(errorCode(await parkActor(host.id, ParkMode.Scrub, host.actor))).toBe('ACCOUNT_DELETION_BLOCKED');
    expect(errorCode(await parkActor(host.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN))).toBe('ACCOUNT_DELETION_BLOCKED');
    expect(await userExists(host.id)).toBe(true);
    expect((await agentAs(vcId, host.actor))?.account?.id).toEqual(host.accountId);

    // Control: the same request for a user whose account hosts nothing is carried out.
    const free = await plainUser('vc-free');
    expect((await parkActor(free.id, ParkMode.Scrub, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    expect(await userExists(free.id)).toBe(false);
  });

  // Legacy: after the virtual contributor is deleted, the space it was invited to lists no invitation for it.
  // PHOENIX GAP (seen 2026-12-08 on develop 78226a9): a virtual contributor cannot be deleted — `parkActor(vc, SCRUB)`
  // and `parkActor(vc, KEPT)` answer VALIDATION for its account admin and for the platform admin, and the schema has
  // no other deletion.
  test.skip('should return invitations after virtual contributor is removed', async () => {
    const sent = (await invite(spaceId, { actors: [vcId] }, host.actor)).data!.invite[0];
    const open = async () =>
      (await readRequests({ resource: spaceId }, host.actor)).data!.requests.edges.filter(e => e.node.id === sent.request?.id && e.node.state === 'INVITED');
    expect(await open()).toHaveLength(1);

    expect((await parkActor(vcId, ParkMode.Scrub, host.actor)).error).toBeUndefined();

    await expect.poll(open, { timeout: 15_000 }).toHaveLength(0);
  });
});
