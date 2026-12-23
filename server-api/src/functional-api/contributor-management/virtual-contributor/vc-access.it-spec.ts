/**
 * Who may read and change a virtual contributor (contributor-management knowledge CM-45, CM-46, CM-48).
 *
 * The rules under test:
 *  - CM-45: a new virtual contributor is visible to its own account only.
 *  - CM-46: "public" means everyone, visitors included; "account" means the members of the spaces the owning account
 *    hosts; "hidden" means only the account admin and platform roles. The profile (name) is public whatever the
 *    visibility.
 *  - CM-48: the account admin or Platform Content Full Access changes it; a change of visibility takes effect at once.
 *
 * Phoenix: the visibility is `Agent.searchVisibility` (PUBLIC / ACCOUNT / HIDDEN), written with `updateAgent`.
 * "Reads the virtual contributor" is taken as: gets what lies beyond the public profile — its configuration, engine,
 * model card and the account it belongs to. A viewer without that read gets no error: those fields come back empty.
 * The profile is `about.displayName`.
 *
 * PRODUCT RULING P9 (confirmed 2026-12-14): "Public: everybody. Account: the host's space members. Hidden: the
 * account admin and Content Full Access." — CM-46 as written.
 *
 * PARKED BY PRODUCT RULING C7 (2026-12-14): "what it does today stays while virtual contributors are reworked, and
 * ruling P9 is parked for it". So the difference below is not filed as a defect; the cells stay skipped until P9 is
 * applied again.
 * The difference (seen 2026-12-07 on develop 78226a9): the visibility does not change who reads. Whatever it is
 * set to, the host and the members of the spaces its account hosts get the details, and a visitor or a signed-in
 * outsider gets none. So against CM-46 a PUBLIC virtual contributor is closed to visitors and outsiders, and a HIDDEN
 * one is open to the members of the account's spaces. No ledger row covers it. Those three cells, and the case that
 * needs them, are skipped below with their bodies.
 */
import {
  addToSpaceByInvitation,
  createAgent,
  createSpace,
  execute,
  PlatformRole,
  UniqueIDGenerator,
  updateAgent,
  type GraphqlActor,
} from '@alkemio/tests-lib';
import { plainUser, platformUser, type Person } from '../../_support/platform-users';

const uid = () => `vcacc${UniqueIDGenerator.getID()}`.toLowerCase();

const RECORD = 'query VcRecord($id: UUID!) { node(id: $id) { id ... on Agent { listed searchVisibility } } }';
const DETAILS = 'query VcDetails($id: UUID!) { node(id: $id) { id ... on Agent { config account { id } engine { __typename } modelCard { __typename } } } }';
const PROFILE = 'query VcProfile($id: UUID!) { node(id: $id) { id ... on Agent { about { displayName } } } }';

/** True when the actor gets the details of the virtual contributor beyond its public profile. */
const readsRecord = async (id: string, actor: GraphqlActor) => {
  const res = await execute<any, any>(DETAILS as any, { id }, actor);
  if (res.error) return false;
  const node = res.data?.node;
  return !!node?.account?.id && !!node?.engine && !!node?.modelCard;
};
const profileName = async (id: string, actor: GraphqlActor) =>
  (await execute<any, any>(PROFILE as any, { id }, actor)).data?.node?.about?.displayName as string | undefined;

type Visibility = 'PUBLIC' | 'ACCOUNT' | 'HIDDEN';

let host: Person;
/** A second host for the cases that change a virtual contributor (an account holds at most three). */
let host2: Person;
let member: Person;
let outsider: Person;
let contentAdmin: Person;
const agents = {} as Record<Visibility, { id: string; name: string }>;
let defaultVisibility: string;
let shared: { id: string; name: string };

const newAgent = async (visibility?: Visibility, on: Person = host) => {
  const name = uid();
  const res = await createAgent(on.accountId, { displayName: name }, on.actor);
  expect(res.error, JSON.stringify(res.error)).toBeUndefined();
  const id = res.data!.createAgent.node.id;
  if (visibility) {
    const set = await updateAgent({ id, searchVisibility: visibility as any }, on.actor);
    expect(set.error, JSON.stringify(set.error)).toBeUndefined();
  }
  return { id, name };
};

describe('Virtual contributor access', () => {
  beforeAll(async () => {
    host = await platformUser('vcacc-host', PlatformRole.FEATURE_BETA_TESTER);
    host2 = await platformUser('vcacc-host2', PlatformRole.FEATURE_BETA_TESTER);
    member = await plainUser('vcacc-member');
    outsider = await plainUser('vcacc-outsider');
    contentAdmin = await platformUser('vcacc-cfa', PlatformRole.CONTENT_FULL_ACCESS);

    // A space on each host's account with one member: "the members of the spaces the owning account hosts".
    for (const owner of [host, host2]) {
      const handle = uid();
      const space = await createSpace({ account: owner.accountId, handle, displayName: `Space ${handle}` }, owner.actor);
      expect(space.error, JSON.stringify(space.error)).toBeUndefined();
      await addToSpaceByInvitation(space.data!.createSpace.node.id, { id: member.id, actor: member.actor }, ['member'], owner.actor);
    }

    agents.PUBLIC = await newAgent('PUBLIC');
    agents.ACCOUNT = await newAgent('ACCOUNT');
    agents.HIDDEN = await newAgent('HIDDEN');

    // The agent the refusals share: its visibility as created is kept for CM-45, then it is opened to everyone.
    shared = await newAgent(undefined, host2);
    defaultVisibility = (await execute<any, any>(RECORD as any, { id: shared.id }, host2.actor)).data?.node?.searchVisibility;
    expect((await updateAgent({ id: shared.id, searchVisibility: 'PUBLIC' as any }, host2.actor)).error).toBeUndefined();
  });

  // CM-45
  test('a new virtual contributor starts visible to its account only', async () => {
    expect(defaultVisibility).toBe('ACCOUNT');
  });

  // CM-46: who reads the record, per visibility.
  describe.each`
    visibility   | visitor  | outsiderReads | memberReads
    ${'PUBLIC'}  | ${true}  | ${true}       | ${true}
    ${'ACCOUNT'} | ${false} | ${false}      | ${true}
    ${'HIDDEN'}  | ${false} | ${false}      | ${false}
  `('visibility $visibility', ({ visibility, visitor, outsiderReads, memberReads }) => {
    const agent = () => agents[visibility as Visibility];

    // PARKED BY PRODUCT RULING C7 (file header): the three cells where Phoenix differs from CM-46 and ruling P9.
    const deviates = (who: 'visitor' | 'outsider' | 'member') =>
      (visibility === 'PUBLIC' && who !== 'member') || (visibility === 'HIDDEN' && who === 'member');
    const cell = (who: 'visitor' | 'outsider' | 'member') => (deviates(who) ? test.skip : test);

    cell('visitor')(`a visitor ${visitor ? 'reads' : 'does not read'} it`, async () => {
      expect(await readsRecord(agent().id, 'anonymous')).toBe(visitor);
    });

    cell('outsider')(`a signed-in user outside the account ${outsiderReads ? 'reads' : 'does not read'} it`, async () => {
      expect(await readsRecord(agent().id, outsider.actor)).toBe(outsiderReads);
    });

    cell('member')(`a member of a space the account hosts ${memberReads ? 'reads' : 'does not read'} it`, async () => {
      expect(await readsRecord(agent().id, member.actor)).toBe(memberReads);
    });

    test('the host and Platform Content Full Access read it', async () => {
      expect(await readsRecord(agent().id, host.actor)).toBe(true);
      expect(await readsRecord(agent().id, contentAdmin.actor)).toBe(true);
    });

    test('its name is readable by everyone, a visitor included', async () => {
      for (const actor of ['anonymous', outsider.actor, member.actor] as GraphqlActor[]) {
        expect(await profileName(agent().id, actor)).toBe(agent().name);
      }
    });
  });

  // Product, 2026-12-14 (page entry C7, "keep the server, one check left"): who READS a virtual contributor stays as
  // the server has it and ruling P9 is parked; what must hold is the settings screen: "Public: everyone, including
  // signed-out visitors, can find it; Account: only members of the host account; Hidden: hidden from search." The
  // check product asked for: "a signed-out visitor finds a Public one in search and in the store, and can open it."
  // Here "find" is the directory of virtual contributors by name, `actors(filter: { types, terms })`, the list a
  // signed-out visitor is served; "open" is its profile by id and by its URL. The search half cannot run on this
  // stack: `search` answers UNAVAILABLE while ELASTICSEARCH_URL is empty (search/search.request.params.ts), and
  // `SearchResultType` has no value for a virtual contributor.
  // Equivalence partitioning on the visibility, the reader fixed (signed out): PUBLIC is the class that must be
  // found; ACCOUNT and HIDDEN are the classes that must not be. The host's own listing is the control for both.
  describe('C7: finding and opening a virtual contributor signed out', () => {
    const DIRECTORY = 'query VcDirectory($filter: ActorFilter) { actors(filter: $filter, first: 100) { edges { node { id about { displayName } } } } }';
    const found = async (agent: { name: string }, actor: GraphqlActor): Promise<string[]> => {
      const res = await execute<any, any>(DIRECTORY as any, { filter: { types: ['virtual_contributor'], terms: agent.name } }, actor);
      expect(res.error, JSON.stringify(res.error)).toBeUndefined();
      return res.data.actors.edges.map((e: any) => e.node.id);
    };
    const OPEN = 'query VcOpen($id: UUID!) { node(id: $id) { id ... on Agent { url about { displayName } } } }';
    const BY_URL = 'query VcByUrl($url: String!) { resolve(url: $url) { state node { id } } }';

    test('a signed-out visitor finds a PUBLIC virtual contributor in the directory and opens its profile', async () => {
      const agent = agents.PUBLIC;
      expect(await found(agent, host.actor), 'control: the host finds it').toEqual([agent.id]);

      expect(await found(agent, 'anonymous')).toEqual([agent.id]);

      const opened = await execute<any, any>(OPEN as any, { id: agent.id }, 'anonymous');
      expect(opened.error, JSON.stringify(opened.error)).toBeUndefined();
      expect(opened.data.node).toMatchObject({ id: agent.id, about: { displayName: agent.name } });
      expect(opened.data.node.url).toBeTruthy();
      const byUrl = await execute<any, any>(BY_URL as any, { url: opened.data.node.url }, 'anonymous');
      expect(byUrl.error, JSON.stringify(byUrl.error)).toBeUndefined();
      expect(byUrl.data.resolve.node?.id).toBe(agent.id);
    });

    // FIXED DEFECT (seen 2026-12-14 on develop 3f4861a): the directory does not follow the visibility. Sent, signed
    // out, `actors(filter: { types: ["virtual_contributor"], terms: <its name> })` for a virtual contributor set to
    // ACCOUNT and for one set to HIDDEN: each came back with its id and name, exactly as the PUBLIC one does. The rule
    // (settings screen, kept by product on 2026-12-14, page entry C7): "Account: only members of the host account" can
    // find it; "Hidden: hidden from search". PRODUCT RULING Q28 (2026-12-15): "Looking up by name
    // in the contributor directory counts as search."
    // Issue: alkem-io/server-go#241 (filed 2026-12-15; product ruling of 2026-12-15: file).
    // Fixed on server-go (issue closed); the case was switched on 2026-12-23 and passes on v1.6.0.
    test.each(['ACCOUNT', 'HIDDEN'] as Visibility[])('a signed-out visitor does not find a %s virtual contributor in the directory', async visibility => {
      const agent = agents[visibility];
      expect(await found(agent, host.actor), 'control: the host finds it').toEqual([agent.id]);

      expect(await found(agent, 'anonymous')).toEqual([]);
    });
  });

  // CM-48: who changes it.
  describe('changing it', () => {
    test.each`
      who                                  | actor
      ${'a visitor'}                       | ${() => 'anonymous'}
      ${'a signed-in user outside'}        | ${() => outsider.actor}
      ${'a member of a space it hosts'}    | ${() => member.actor}
    `('$who cannot change the visibility or the listing', async ({ actor }) => {
      const agent = shared;
      expect((await updateAgent({ id: agent.id, searchVisibility: 'HIDDEN' as any }, actor())).error).toBeDefined();
      expect((await updateAgent({ id: agent.id, listed: false }, actor())).error).toBeDefined();
      const read = (await execute<any, any>(RECORD as any, { id: agent.id }, host2.actor)).data.node;
      expect(read).toMatchObject({ searchVisibility: 'PUBLIC', listed: true });
    });

    test('Platform Content Full Access changes the visibility of a virtual contributor it does not host', async () => {
      const agent = await newAgent('PUBLIC', host2);
      expect((await updateAgent({ id: agent.id, searchVisibility: 'HIDDEN' as any }, contentAdmin.actor)).error).toBeUndefined();
      expect((await execute<any, any>(RECORD as any, { id: agent.id }, host2.actor)).data.node.searchVisibility).toBe('HIDDEN');
    });

    // CM-48: "takes effect at once" — the same reader, before and after.
    // PARKED BY PRODUCT RULING C7 (file header): a PUBLIC one is closed to an outsider from the start, so this cannot pass.
    test.skip('hiding a public virtual contributor closes it to an outsider at once, and opening it again restores the read', async () => {
      const agent = await newAgent('PUBLIC', host2);
      expect(await readsRecord(agent.id, outsider.actor)).toBe(true);

      expect((await updateAgent({ id: agent.id, searchVisibility: 'HIDDEN' as any }, host2.actor)).error).toBeUndefined();
      expect(await readsRecord(agent.id, outsider.actor)).toBe(false);
      expect(await readsRecord(agent.id, member.actor)).toBe(false);

      expect((await updateAgent({ id: agent.id, searchVisibility: 'ACCOUNT' as any }, host2.actor)).error).toBeUndefined();
      expect(await readsRecord(agent.id, outsider.actor)).toBe(false);
      expect(await readsRecord(agent.id, member.actor)).toBe(true);

      expect((await updateAgent({ id: agent.id, searchVisibility: 'PUBLIC' as any }, host2.actor)).error).toBeUndefined();
      expect(await readsRecord(agent.id, outsider.actor)).toBe(true);
    });

    // What Phoenix does keep to the account's community, whatever the visibility: the two management fields.
    test('the listing and the visibility setting are read by the host and a space member, not by an outsider or a visitor', async () => {
      const reads = async (actor: GraphqlActor) => !(await execute<any, any>(RECORD as any, { id: shared.id }, actor)).error;
      expect(await reads(host2.actor)).toBe(true);
      expect(await reads(member.actor)).toBe(true);
      expect(await reads(outsider.actor)).toBe(false);
      expect(await reads('anonymous')).toBe(false);
    });
  });
});
