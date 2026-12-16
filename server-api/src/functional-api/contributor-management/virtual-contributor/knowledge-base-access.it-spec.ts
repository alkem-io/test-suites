/**
 * Who is shown what a virtual contributor knows from (contributor-management knowledge CM-46, CM-47; legacy "Virtual
 * Contributor ACCESS" matrix: VC visibility × knowledge visibility × role, for a space-based and a knowledge-based
 * virtual contributor).
 *
 * Phoenix: a virtual contributor's knowledge is either a space of its account (`knowledgeKind` "space", with
 * `knowledge` the space) or a knowledge base of its own ("knowledge_base"). Both fields are part of the details that
 * only the host, the members of the spaces its account hosts and the platform admin are given; a visitor and a
 * signed-in outsider get neither — whatever the visibility setting says (the difference from ruling P9, parked by product ruling C7, pinned in
 * vc-access.it-spec.ts; the two cells it changes here are skipped below with their bodies).
 *
 * What a reader may do in the knowledge follows the space itself: the host may change it and add to it, a member
 * reads it.
 *
 * PHOENIX GAP: a knowledge base of its own is not reachable through the API — `knowledge` is empty for it, also for
 * the host — so the legacy rows about its contents (callouts, storage) have nothing to run against. One skipped case
 * at the end holds that expectation.
 */
import {
  addToSpaceByInvitation,
  createAgent,
  createSpace,
  execute,
  PlatformRole,
  TestUser,
  UniqueIDGenerator,
  updateAgent,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';

const ADMIN = TestUser.GLOBAL_ADMIN;
const uid = () => `vckb${UniqueIDGenerator.getID()}`.toLowerCase();
const KNOWLEDGE = 'query VcKnowledge($id: UUID!) { node(id: $id) { ... on Agent { knowledgeKind knowledge { id can { read update createPost } } } } }';

type Seen = { kind: string | null; space: string | null; can: { read: boolean; update: boolean; createPost: boolean } | null };
const seenBy = async (agent: string, actor: GraphqlActor): Promise<Seen> => {
  const res = await execute<any, any>(KNOWLEDGE as any, { id: agent }, actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const node = res.data.node;
  return { kind: node.knowledgeKind ?? null, space: node.knowledge?.id ?? null, can: node.knowledge?.can ?? null };
};

describe('Virtual contributor knowledge: who is shown it', () => {
  let host: Person;
  let member: Person;
  let outsider: Person;
  let space: string;
  let spaceBased: string;
  let ownKnowledge: string;

  beforeAll(async () => {
    host = await platformUser('vckb-host', PlatformRole.FEATURE_BETA_TESTER);
    member = await plainUser('vckb-member');
    outsider = await plainUser('vckb-outsider');
    const handle = uid();
    space = (await createSpace({ account: host.accountId, handle, displayName: `Space ${handle}` }, host.actor)).data!.createSpace.node.id;
    await addToSpaceByInvitation(space, { id: member.id, actor: member.actor }, ['member'], host.actor);

    const onSpace = await createAgent(host.accountId, { displayName: uid(), knowledgeSource: 'space', knowledge: space }, host.actor);
    expect(onSpace.error, JSON.stringify(onSpace.error)).toBeUndefined();
    spaceBased = onSpace.data!.createAgent.node.id;
    const own = await createAgent(host.accountId, { displayName: uid(), knowledgeSource: 'owned' }, host.actor);
    expect(own.error, JSON.stringify(own.error)).toBeUndefined();
    ownKnowledge = own.data!.createAgent.node.id;
  });

  describe.each(['PUBLIC', 'ACCOUNT', 'HIDDEN'] as const)('visibility %s', visibility => {
    beforeAll(async () => {
      for (const id of [spaceBased, ownKnowledge]) {
        expect((await updateAgent({ id, searchVisibility: visibility as any }, host.actor)).error).toBeUndefined();
      }
    });

    describe('one that uses a space', () => {
      test('the host is shown the space and may change it and add to it', async () => {
        expect(await seenBy(spaceBased, host.actor)).toEqual({ kind: 'space', space, can: { read: true, update: true, createPost: true } });
      });

      test('the platform admin is shown the space with the same rights', async () => {
        expect(await seenBy(spaceBased, ADMIN)).toEqual({ kind: 'space', space, can: { read: true, update: true, createPost: true } });
      });

      // CM-46: "hidden" should close this to the member; the deviation keeps it open, so that cell is skipped.
      (visibility === 'HIDDEN' ? test.skip : test)(`a member of the account's space ${visibility === 'HIDDEN' ? 'is not shown it' : 'is shown the space and may only read it'}`, async () => {
        const expected = visibility === 'HIDDEN' ? { kind: null, space: null, can: null } : { kind: 'space', space, can: { read: true, update: false, createPost: false } };
        expect(await seenBy(spaceBased, member.actor)).toEqual(expected);
      });

      // CM-46: "public" should open this to everybody; the deviation keeps it closed, so that cell is skipped.
      (visibility === 'PUBLIC' ? test.skip : test)(`a signed-in outsider and a visitor ${visibility === 'PUBLIC' ? 'are told what kind of knowledge it has' : 'are shown neither the kind nor the space'}`, async () => {
        for (const actor of [outsider.actor, 'anonymous'] as GraphqlActor[]) {
          const seen = await seenBy(spaceBased, actor);
          if (visibility === 'PUBLIC') expect(seen.kind).toBe('space');
          else expect(seen).toEqual({ kind: null, space: null, can: null });
        }
      });
    });

    describe('one with a knowledge base of its own', () => {
      test('the host, a member of the account\'s space and the platform admin are told it has its own knowledge base', async () => {
        for (const actor of [host.actor, ADMIN, ...(visibility === 'HIDDEN' ? [] : [member.actor])] as GraphqlActor[]) {
          expect((await seenBy(ownKnowledge, actor)).kind).toBe('knowledge_base');
        }
      });

      (visibility === 'PUBLIC' ? test.skip : test)(`a signed-in outsider and a visitor ${visibility === 'PUBLIC' ? 'are told what kind of knowledge it has' : 'are not told what it knows from'}`, async () => {
        for (const actor of [outsider.actor, 'anonymous'] as GraphqlActor[]) {
          const seen = await seenBy(ownKnowledge, actor);
          if (visibility === 'PUBLIC') expect(seen.kind).toBe('knowledge_base');
          else expect(seen.kind).toBeNull();
        }
      });
    });
  });

  // Live guard for the skipped cells: what the deviation does today.
  test('today: the visibility setting changes nothing — a member is shown a HIDDEN one, an outsider is not shown a PUBLIC one', async () => {
    expect((await updateAgent({ id: spaceBased, searchVisibility: 'HIDDEN' as any }, host.actor)).error).toBeUndefined();
    expect((await seenBy(spaceBased, member.actor)).space).toBe(space);
    expect((await updateAgent({ id: spaceBased, searchVisibility: 'PUBLIC' as any }, host.actor)).error).toBeUndefined();
    expect(await seenBy(spaceBased, outsider.actor)).toEqual({ kind: null, space: null, can: null });
  });

  // Not being shown the link from the virtual contributor does not hide the space: it keeps its own rules.
  test('the space itself is still read under its own rules by somebody who is not shown the link', async () => {
    const res = await execute<any, any>('query KbSpace($id: UUID!) { node(id: $id) { id } }' as any, { id: space }, outsider.actor);
    expect(res.error).toBeUndefined();
    expect(res.data.node.id).toBe(space);
  });

  // PHOENIX GAP (file header).
  test.skip('the host reaches the contents of a knowledge base of its own', async () => {
    const seen = await seenBy(ownKnowledge, host.actor);
    expect(seen.space).not.toBeNull();
    expect(seen.can).toMatchObject({ read: true, update: true, createPost: true });
  });
});
