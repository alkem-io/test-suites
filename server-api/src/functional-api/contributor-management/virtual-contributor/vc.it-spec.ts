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
  RequestState,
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

  // Legacy: after the virtual contributor is deleted, the space it was invited to lists no invitation for it
  // (CM-50: "A deleted contributor must not linger in a community's pending list").
  // Was a PHOENIX GAP on 2026-12-08 (develop 78226a9: `parkActor(vc, …)` answered VALIDATION in both modes).
  // Re-checked 2026-12-14 on develop 3f4861a: `parkActor(vc, KEPT)` is carried out for the account's host, and that
  // is the deletion this case drives (FC-I3, signed). `parkActor(vc, SCRUB)` still answers SCRUB_NOT_AVAILABLE; that
  // refusal changes nothing, which is asserted first. Phoenix keeps the invitation as a closed record (CANCELLED, no
  // actor, no event left to take) instead of removing the row: the rule holds as "no open invitation".
  test('should return invitations after virtual contributor is removed', async () => {
    // A contributor of its own, so the cases above do not depend on this one.
    const vc = await createAgent(host.accountId, { displayName: uid(), knowledgeSource: 'owned' }, host.actor);
    expect(vc.error, JSON.stringify(vc.error)).toBeUndefined();
    const removedVc = vc.data!.createAgent.node.id;
    const sent = (await invite(spaceId, { actors: [removedVc] }, host.actor)).data!.invite[0];
    expect(sent.outcome).toBe('SENT');
    const requests = async (state?: RequestState) =>
      (await readRequests({ resource: spaceId, state }, host.actor)).data!.requests.edges.map(e => e.node);
    const open = async () => (await requests()).filter(r => r.state === 'INVITED');
    expect((await open()).map(r => ({ id: r.id, actor: r.actor?.id }))).toEqual([{ id: sent.request!.id, actor: removedVc }]);

    expect(errorCode(await parkActor(removedVc, ParkMode.Scrub, host.actor))).toBe('SCRUB_NOT_AVAILABLE');
    expect(await open()).toHaveLength(1);

    const removed = await parkActor(removedVc, ParkMode.Kept, host.actor);
    expect(removed.error, JSON.stringify(removed.error)).toBeUndefined();
    expect(removed.data!.parkActor).toEqual({ id: removedVc, mode: 'KEPT' });

    // The contributor is gone, and the space lists no open invitation: for it or for anybody (it was the only one).
    expect(await agentAs(removedVc, host.actor)).toBeNull();
    await expect.poll(open, { timeout: 15_000 }).toEqual([]);
    // A cancelled request is left out of the default list (server-go#204) and is read by naming its state.
    expect((await requests()).map(r => r.id)).not.toContain(sent.request!.id);
    const closed = (await requests(RequestState.Cancelled)).find(r => r.id === sent.request!.id);
    expect(closed).toMatchObject({ state: 'CANCELLED', actor: null, availableEvents: [] });
  });
});
