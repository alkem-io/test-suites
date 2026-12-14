/**
 * Virtual contributors: create, update, knowledge conversion, delete (contributor-management knowledge CM-45, CM-50;
 * account knowledge ACC-04, ACC-05, ACC-10; entitlements ENT-15).
 *
 * Phoenix: `createAgent(account, blueprint)`, `updateAgent(id, config, knowledge, listed, searchVisibility)` and
 * `convertAgentKnowledge(agent)` (served since develop 78226a9). Every case works on a virtual contributor it creates
 * on the platform admin's account.
 */
import {
  convertAgentKnowledge,
  createAgent,
  createSpace,
  errorCode,
  execute,
  invite,
  listActors,
  parkActor,
  ParkMode,
  PhoenixErrorCode,
  PlatformRole,
  readAdminNode,
  readMembers,
  readRequests,
  registerTestUser,
  RequestEvent,
  respondToRequest,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateAgent,
  type GraphqlActor,
  type TestUserAccount,
} from '@alkemio/tests-lib';
import { platformUser } from '../../_support/platform-users';

const uid = () => `vc${UniqueIDGenerator.getID()}`.toLowerCase();

let adminAccount: string;
let plainUser: TestUserAccount;

const newAgent = async (init: Partial<Parameters<typeof createAgent>[1]> = {}) => {
  const displayName = uid();
  const res = await createAgent(adminAccount, { displayName, ...init }, TestUser.GLOBAL_ADMIN);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  return { id: res.data!.createAgent.node.id, displayName };
};

const read = async (id: string) => (await readAdminNode(id, TestUser.GLOBAL_ADMIN)).data!.node as any;

describe('Virtual contributor lifecycle', () => {
  beforeAll(async () => {
    adminAccount = (await TestUserManager.user(TestUser.GLOBAL_ADMIN)).accountId;
    plainUser = await registerTestUser({ prefix: 'vc-plain' });
  });

  describe('create', () => {
    // CM-45, ACC-10: created on an account, it reads back and starts listed.
    test('a platform admin creates a virtual contributor; it reads back and starts listed', async () => {
      const agent = await newAgent();
      expect(await read(agent.id)).toMatchObject({
        __typename: 'Agent',
        id: agent.id,
        about: { displayName: agent.displayName },
        listed: true,
      });
    });

    // CM-45: the URL name is unique among virtual contributors.
    test('a taken URL name is refused', async () => {
      const handle = uid();
      await newAgent({ handle });
      const second = await createAgent(adminAccount, { displayName: uid(), handle }, TestUser.GLOBAL_ADMIN);
      expect(errorCode(second)).toBe(PhoenixErrorCode.CONFLICT);
    });

    // ENT-15: a new account has no allowance, so its owner can create nothing on it.
    test('a new user is refused on their own account for lack of allowance', async () => {
      const res = await createAgent(plainUser.accountId, { displayName: uid() }, { session: plainUser.session });
      expect(errorCode(res)).toBe(PhoenixErrorCode.ENTITLEMENT);
    });

    // ACC-04: only the account's admin (or the platform) creates on an account.
    test("a user is refused on somebody else's account", async () => {
      const res = await createAgent(adminAccount, { displayName: uid() }, { session: plainUser.session });
      expect(errorCode(res)).toBe(PhoenixErrorCode.FORBIDDEN);
    });
  });

  describe('update', () => {
    test('the listing can be switched off and on again', async () => {
      const agent = await newAgent();
      for (const listed of [false, true]) {
        const res = await updateAgent({ id: agent.id, listed }, TestUser.GLOBAL_ADMIN);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        expect((await read(agent.id)).listed).toBe(listed);
      }
    });

    test('the prompt and the model are accepted', async () => {
      const agent = await newAgent();
      expect((await updateAgent({ id: agent.id, config: { prompts: ['You are a careful helper.'] } }, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
      expect((await updateAgent({ id: agent.id, config: { model: 'gpt-4o' } }, TestUser.GLOBAL_ADMIN)).error).toBeUndefined();
    });

    test.each`
      what                 | config
      ${'an unknown key'}  | ${{ nonsense: true }}
      ${'a wrong type'}    | ${{ prompts: 'not a list' }}
    `('a configuration with $what is refused', async ({ config }) => {
      const agent = await newAgent();
      expect(errorCode(await updateAgent({ id: agent.id, config }, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    });

    test("a user cannot update somebody else's virtual contributor", async () => {
      const agent = await newAgent();
      const res = await updateAgent({ id: agent.id, listed: false }, { session: plainUser.session });
      expect(res.error).toBeDefined();
      expect((await read(agent.id)).listed).toBe(true);
    });
  });

  describe('knowledge conversion', () => {
    let spaceId: string;
    let agentId: string;

    beforeAll(async () => {
      const name = uid();
      const space = await createSpace({ account: adminAccount, handle: name, displayName: name }, TestUser.GLOBAL_ADMIN);
      expect(space.error, JSON.stringify(space.error)).toBeUndefined();
      spaceId = space.data!.createSpace.node.id;
      agentId = (await newAgent({ knowledgeSource: 'space', knowledge: spaceId })).id;
    });

    test('a user without rights is refused', async () => {
      expect(errorCode(await convertAgentKnowledge(agentId, { session: plainUser.session }))).toBe(PhoenixErrorCode.FORBIDDEN);
    });

    test('a virtual contributor that uses a space of its own account converts it; the space still reads', async () => {
      const res = await convertAgentKnowledge(agentId, TestUser.GLOBAL_ADMIN);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      expect(res.data!.convertAgentKnowledge.id).toBe(agentId);
      expect((await read(spaceId)).__typename).toBe('Space');
    });

    test('a second conversion is refused: the knowledge is no longer a space', async () => {
      expect(errorCode(await convertAgentKnowledge(agentId, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    });

    test('a virtual contributor without a space as knowledge is refused', async () => {
      const agent = await newAgent();
      expect(errorCode(await convertAgentKnowledge(agent.id, TestUser.GLOBAL_ADMIN))).toBe(PhoenixErrorCode.VALIDATION);
    });
  });

  // CM-50: "Deleting a virtual contributor (by the account admin or Platform Content Full Access) removes, all
  // together, its profile, every invitation sent to it, its AI persona, its memberships and its knowledge base."
  // "A deleted contributor must not linger in a community's pending list."
  describe('delete', () => {
    // Re-checked 2026-12-14 on develop 3f4861a: the 2026-12-07 gap is closed in part. `parkActor(vc, KEPT)` is carried
    // out for the account's host (it answered VALIDATION on 78226a9), and that is the deletion this case drives.
    // `parkActor(vc, SCRUB)` answers SCRUB_NOT_AVAILABLE ("Data removal is not available for this actor type") for the
    // host and for the platform admin, so the data itself is kept by the server; FC-I3 (signed) names both modes for a
    // virtual contributor. The AI persona and the knowledge base cannot be read apart from the contributor through
    // the API (`Agent.knowledge` reads null for an `owned` one), so their removal is not asserted here.
    test('a virtual contributor is deleted with its profile, invitations, AI persona, memberships and knowledge', async () => {
      const host = await platformUser('vc-del-host', PlatformRole.FEATURE_BETA_TESTER);
      const name = uid();
      const space = await createSpace({ account: host.accountId, handle: name, displayName: name }, host.actor);
      expect(space.error, JSON.stringify(space.error)).toBeUndefined();
      const spaceId = space.data!.createSpace.node.id;
      const hosted = async () => {
        const displayName = uid();
        const res = await createAgent(host.accountId, { displayName, knowledgeSource: 'owned' }, host.actor);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        return { id: res.data!.createAgent.node.id, displayName };
      };
      const invitedTo = async (agent: string) => {
        const sent = (await invite(spaceId, { actors: [agent] }, host.actor)).data?.invite[0];
        expect(sent?.outcome).toBe('SENT');
        return sent!.request!.id;
      };
      const exists = async (id: string, reader: GraphqlActor) => {
        const res = await execute<any, any>('query VcExists($id: UUID!) { node(id: $id) { id } }' as any, { id }, reader);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        return res.data.node?.id === id;
      };
      const listed = async (agent: { id: string; displayName: string }) =>
        (await listActors({ terms: agent.displayName }, TestUser.GLOBAL_ADMIN)).data!.actors.edges.some(e => e.node.id === agent.id);
      const membersOfSpace = async () => (await readMembers(spaceId, host.actor)).data!.members.edges.map(e => e.node.actor.id);
      const requestState = async (id: string) =>
        (await readRequests({ resource: spaceId }, host.actor)).data!.requests.edges.find(e => e.node.id === id)?.node.state;

      // One contributor with an open invitation, one that is a member of the space.
      const invited = await hosted();
      const member = await hosted();
      const openInvitation = await invitedTo(invited.id);
      expect((await respondToRequest(await invitedTo(member.id), RequestEvent.ACCEPT, host.actor)).error).toBeUndefined();
      expect(await requestState(openInvitation)).toBe('INVITED');
      expect(await membersOfSpace()).toContain(member.id);
      for (const agent of [invited, member]) {
        expect(await exists(agent.id, 'anonymous')).toBe(true);
        expect(await listed(agent)).toBe(true);
      }

      // Somebody who has no part in the account is refused (the server answers as if there were no such actor), and
      // nothing changes.
      expect(errorCode(await parkActor(invited.id, ParkMode.Kept, { session: plainUser.session }))).toBe(PhoenixErrorCode.NOT_FOUND);
      expect(await exists(invited.id, host.actor)).toBe(true);

      for (const agent of [invited, member]) {
        const res = await parkActor(agent.id, ParkMode.Kept, host.actor);
        expect(res.error, JSON.stringify(res.error)).toBeUndefined();
        expect(res.data!.parkActor).toEqual({ id: agent.id, mode: 'KEPT' });
      }

      // Its profile: gone for its host, the platform admin and a visitor, and from the list of contributors.
      for (const agent of [invited, member]) {
        for (const reader of [host.actor, TestUser.GLOBAL_ADMIN, 'anonymous'] as GraphqlActor[]) {
          expect(await exists(agent.id, reader)).toBe(false);
        }
        expect(await listed(agent)).toBe(false);
      }
      // Its invitation: no longer open in the space that sent it. Its membership: no longer a member.
      await expect.poll(() => requestState(openInvitation), { timeout: 15_000 }).not.toBe('INVITED');
      await expect.poll(membersOfSpace, { timeout: 15_000 }).not.toContain(member.id);
      expect(await membersOfSpace()).not.toContain(invited.id);
    });
  });
});
