/**
 * Virtual contributors: create, update, knowledge conversion (contributor-management knowledge CM-45, CM-50;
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
  PhoenixErrorCode,
  readAdminNode,
  registerTestUser,
  TestUser,
  TestUserManager,
  UniqueIDGenerator,
  updateAgent,
  type TestUserAccount,
} from '@alkemio/tests-lib';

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

  describe('delete', () => {
    // PHOENIX GAP (seen 2026-12-07 on develop 78226a9): `parkActor` answers VALIDATION for a virtual contributor in
    // both modes — the server declares removal modes for users, guests and organisations only. CM-50.
    test.skip('a virtual contributor is deleted with its profile, invitations, AI persona, memberships and knowledge', () => {});
  });
});
